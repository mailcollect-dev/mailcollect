// Full Web Push (post-v1 item): VAPID key management + delivery worker.
//
// Subscriptions live server-side (push_subscriptions, migration 0008). On each
// message_ingested the worker filters subscriptions by their per-user criteria
// (all vs from/subject contains) and by message visibility for the subscriber,
// then sends a Web Push payload via web-push (service worker shows it even
// when the browser is backgrounded). Failed sends never affect ingest; gone
// endpoints (HTTP 404/410) are removed.
import { createRequire } from 'node:module'
import type { PushCriteria, PushConfigView } from '@mailcollect/shared'
import type { StoredMessageMeta } from '../contracts.js'
import type { InProcessEventBus } from '../core/index.js'
import type { StorageHandles } from '../storage/index.js'
import type { PushSubscriptionRecord } from '../storage/push.store.js'
import type { SqlAdminStore } from '../storage/admin.store.js'
import { SETTINGS_KEYS } from '../storage/constants.js'

interface WebPushModule {
  generateVAPIDKeys(): { publicKey: string; privateKey: string }
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL?: number; urgency?: string },
  ): Promise<{ statusCode?: number }>
}

// web-push is CommonJS: load via createRequire so both tsx/ESM and vitest get
// the real module object (its CJS export has no ESM default binding).
const require = createRequire(import.meta.url)
const webpush = require('web-push') as WebPushModule

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export interface PushPayload {
  title: string
  body: string
  id: string
}

export type PushSendResult = { statusCode?: number }
export type PushSender = (
  sub: Pick<PushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>,
  payload: PushPayload,
  vapid: VapidConfig,
) => Promise<PushSendResult>

const VAPID_SETTING_KEY = 'push.vapid'

export interface PushLogger {
  info?(obj?: unknown, msg?: string): void
  warn?(obj?: unknown, msg?: string): void
  error?(obj?: unknown, msg?: string): void
}

/** Resolve VAPID keys: env pair first, else persisted setting, else generate + persist. */
export async function loadVapid(
  admin: Pick<SqlAdminStore, 'getSetting' | 'setSetting'>,
  env: Record<string, string | undefined> = process.env,
): Promise<VapidConfig> {
  const envPub = env.VAPID_PUBLIC_KEY?.trim()
  const envPriv = env.VAPID_PRIVATE_KEY?.trim()
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:admin@mailcollect.local'
  if (envPub && envPriv) return { publicKey: envPub, privateKey: envPriv, subject }
  const stored = await admin.getSetting<Partial<VapidConfig> | null>(VAPID_SETTING_KEY, null)
  if (stored?.publicKey && stored?.privateKey) {
    return { publicKey: stored.publicKey, privateKey: stored.privateKey, subject: stored.subject || subject }
  }
  const generated = webpush.generateVAPIDKeys()
  const cfg: VapidConfig = { publicKey: generated.publicKey, privateKey: generated.privateKey, subject }
  await admin.setSetting(VAPID_SETTING_KEY, cfg)
  return cfg
}

export async function pushConfigView(
  admin: Pick<SqlAdminStore, 'getSetting' | 'setSetting'>,
  env: Record<string, string | undefined> = process.env,
): Promise<PushConfigView> {
  try {
    const vapid = await loadVapid(admin, env)
    return { enabled: true, publicKey: vapid.publicKey, subject: vapid.subject }
  } catch {
    return { enabled: false, publicKey: null, subject: null }
  }
}

/** Per-user criteria match (task: all visible messages, or matching criteria). */
export function criteriaMatches(criteria: PushCriteria, meta: Pick<StoredMessageMeta, 'from' | 'subject'>): boolean {
  if (criteria.mode !== 'criteria') return true
  const fromNeedle = criteria.fromContains?.trim().toLowerCase() ?? ''
  const subjectNeedle = criteria.subjectContains?.trim().toLowerCase() ?? ''
  if (fromNeedle && !(meta.from ?? '').toLowerCase().includes(fromNeedle)) return false
  if (subjectNeedle && !(meta.subject ?? '').toLowerCase().includes(subjectNeedle)) return false
  return Boolean(fromNeedle || subjectNeedle)
}

export function pushPayloadFor(meta: Pick<StoredMessageMeta, 'id' | 'from' | 'subject' | 'snippet'>): PushPayload {
  return {
    title: `${meta.from || 'unknown sender'} — ${meta.subject || '(no subject)'}`,
    body: meta.snippet ?? '',
    id: meta.id,
  }
}

const defaultSender: PushSender = async (sub, payload, vapid) => {
  const res = await webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    {
      vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 300,
      urgency: 'normal',
    },
  )
  return { statusCode: typeof res?.statusCode === 'number' ? res.statusCode : 201 }
}

export interface PushWorkerOptions {
  storage: Pick<StorageHandles, 'push' | 'messages' | 'admin'>
  bus: InProcessEventBus
  logger?: PushLogger
  /** Test seam: override the web-push sender. */
  send?: PushSender
  env?: Record<string, string | undefined>
}

export class PushWorker {
  private readonly opts: PushWorkerOptions
  private readonly inflight = new Set<Promise<unknown>>()
  private subscribed = false

  private readonly handler = (payload: { meta: StoredMessageMeta }): void => {
    const job = this.deliverFor(payload.meta)
      .catch((err: unknown) => {
        this.opts.logger?.warn?.({ err: String(err), messageId: payload.meta?.id }, 'push delivery run failed')
      })
      .finally(() => {
        this.inflight.delete(job)
      })
    this.inflight.add(job)
  }

  constructor(opts: PushWorkerOptions) {
    this.opts = opts
  }

  start(): void {
    if (this.subscribed) return
    this.subscribed = true
    this.opts.bus.on('message_ingested', this.handler)
  }

  async stop(): Promise<void> {
    if (this.subscribed) {
      this.subscribed = false
      this.opts.bus.off('message_ingested', this.handler)
    }
    if (this.inflight.size > 0) await Promise.allSettled([...this.inflight])
  }

  /** One arrival -> push to every eligible subscription. */
  async deliverFor(meta: StoredMessageMeta): Promise<void> {
    const subs = await this.opts.storage.push.listAll()
    if (subs.length === 0) return
    let vapid: VapidConfig
    try {
      vapid = await loadVapid(this.opts.storage.admin, this.opts.env ?? process.env)
    } catch (err) {
      this.opts.logger?.warn?.({ err: String(err) }, 'push disabled: VAPID keys unavailable')
      return
    }
    const sender = this.opts.send ?? defaultSender
    const payload = pushPayloadFor(meta)
    for (const sub of subs) {
      if (!criteriaMatches(sub.criteria, meta)) continue
      let visible = false
      try {
        visible = await this.opts.storage.messages.visibleTo(sub.userId, meta.id)
      } catch {
        visible = false
      }
      if (!visible) continue
      try {
        const res = await sender(sub, payload, vapid)
        if (res.statusCode === 404 || res.statusCode === 410) {
          await this.opts.storage.push.deleteByEndpoint(sub.endpoint)
        }
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode
        if (code === 404 || code === 410) {
          await this.opts.storage.push.deleteByEndpoint(sub.endpoint)
        } else {
          this.opts.logger?.warn?.({ err: String(err), userId: sub.userId }, 'push send failed')
        }
      }
    }
  }
}
