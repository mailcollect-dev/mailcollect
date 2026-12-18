// WebhookDeliveryWorker — outbound HTTP notifications (PROJECT_NOTES: Webhooks).
//
// Subscribes to `message_ingested` on the in-process bus. For every enabled
// webhook the message must fire under the webhook's EXPLICIT bound target
// (never "whatever anonymous can see"), mirroring the app mock's semantics:
//   rule      -> the rule's ConditionGroup matches the message (rules engine)
//   user      -> the message is visible to that user (storage predicate)
//   anonymous -> visible to the shared anonymous identity
//   group     -> visible to at least one group member
//
// Delivery: at-least-once, POST application/json, node:http/https only.
// When the webhook carries a secret the body is signed HMAC-SHA256 and sent
// in X-MailCollect-Signature as the hex digest of the exact bytes posted
// (same header/semantics the app mock documents). Retries use the webhook's
// maxAttempts with exponential backoff capped at maxDelayMs; every attempt
// writes a delivery row (status, response code, error, duration) so the
// admin dashboard can show the log.
//
// SSRF guard: only http(s) targets are ever dialed — a stored non-http(s)
// URL is refused as a failed delivery, never fetched. localhost stays legal
// (it is the self-test target of the zero-config story).
import { createHmac } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import { lookup } from 'node:dns/promises'
import type { StoredMessageMeta, RulesEngine } from '../contracts.js'
import type { InProcessEventBus } from '../core/index.js'
import { emailFromMeta } from '../api/context.js'
import { ANONYMOUS_USER_ID } from '../storage/constants.js'
import type { WebhookBinding, WebhookRecord } from '../storage/admin.store.js'
import type { StorageHandles } from '../storage/index.js'
import type { JobsLogger } from './retention.js'

export interface WebhookWorkerOptions {
  storage: Pick<StorageHandles, 'admin' | 'messages'>
  bus: InProcessEventBus
  rules: RulesEngine
  logger?: JobsLogger
  /** First retry delay; doubles per attempt (default 1000 ms). */
  baseDelayMs?: number
  /** Backoff ceiling (default 30_000 ms). */
  maxDelayMs?: number
  /** Per-request timeout (default 10_000 ms). */
  requestTimeoutMs?: number
}

/** JSON payload: metadata + full content (PROJECT_NOTES: Webhooks payload). */
export function webhookPayload(webhookId: string, meta: StoredMessageMeta): Record<string, unknown> {
  return {
    webhookId,
    event: 'message_ingested',
    message: {
      id: meta.id,
      receivedAt: meta.receivedAt,
      from: meta.from,
      to: meta.to,
      cc: meta.cc,
      bcc: meta.bcc,
      subject: meta.subject,
      messageId: meta.messageId,
      inReplyTo: meta.inReplyTo,
      references: meta.references,
      size: meta.size,
      snippet: meta.snippet,
      attachments: meta.attachments.map((a) => ({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
      })),
      bodyText: meta.bodyText ?? '',
      headers: meta.headers ?? {},
    },
  }
}

/** X-MailCollect-Signature: hex HMAC-SHA256 of the body with the webhook secret. */
export function signPayload(secret: string, body: Buffer): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

/**
 * SSRF guard 2 helper (pentest PT-02): returns a refusal reason when the
 * target hostname is (or resolves to) a link-local address — the cloud
 * instance-metadata range 169.254.0.0/16, fe80::/10, or the GCE metadata
 * name. DNS resolution failures are NOT blocked here (delivery just fails
 * downstream). Loopback/RFC1918 are intentionally not covered — legal by
 * design for the zero-config self-test story.
 */
export async function blockedLinkLocal(hostname: string): Promise<string | null> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'metadata.google.internal') return 'refused link-local metadata host'
  if (/^169\.254\./.test(host)) return 'refused link-local (169.254.0.0/16) target'
  if (/^fe80:/i.test(host)) return 'refused link-local (fe80::/10) target'
  let addrs: { address: string }[]
  try {
    addrs = await lookup(host, { all: true })
  } catch {
    return null
  }
  for (const { address } of addrs) {
    const a = address.toLowerCase()
    if (/^169\.254\./.test(a)) return `refused: ${host} resolves to link-local ${address}`
    if (/^fe80:/i.test(a)) return `refused: ${host} resolves to link-local ${address}`
  }
  return null
}

export class WebhookDeliveryWorker {
  private readonly opts: WebhookWorkerOptions
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly sleepFinishers = new Set<() => void>()
  private subscribed = false
  private stopping = false
  private readonly handler = (p: { meta: StoredMessageMeta }): void => {
    const run = this.deliverFor(p.meta).catch((err: unknown) => {
      this.opts.logger?.error({ err: String(err), messageId: p.meta.id }, 'webhook delivery run failed')
    })
    this.inflight.add(run)
    void run.finally(() => this.inflight.delete(run))
  }

  constructor(opts: WebhookWorkerOptions) {
    this.opts = opts
  }

  /** Subscribe to bus arrivals (idempotent). */
  start(): void {
    if (this.subscribed) return
    this.subscribed = true
    this.opts.bus.on('message_ingested', this.handler)
  }

  /** Unsubscribe and drain in-flight chains; pending backoff sleeps abort. */
  async stop(): Promise<void> {
    this.stopping = true
    this.opts.bus.off('message_ingested', this.handler)
    for (const finish of Array.from(this.sleepFinishers)) finish()
    await Promise.allSettled(Array.from(this.inflight))
  }

  /** One arrival -> one delivery chain per matching enabled webhook. */
  async deliverFor(meta: StoredMessageMeta): Promise<void> {
    const webhooks = await this.opts.storage.admin.listWebhooks()
    for (const hook of webhooks) {
      if (!hook.enabled) continue
      if (!(await this.matchesBinding(hook.binding, meta))) continue
      await this.deliver(hook, meta)
    }
  }

  /** Bound-target semantics (mirrors app/server/utils/ingest.ts). */
  private async matchesBinding(binding: WebhookBinding, meta: StoredMessageMeta): Promise<boolean> {
    const { storage, rules } = this.opts
    switch (binding.kind) {
      case 'rule': {
        const rule = await storage.admin.getRule(binding.ruleId)
        if (!rule || !rule.enabled) return false
        return rules.matches(rule.match, emailFromMeta(meta))
      }
      case 'anonymous':
        return storage.messages.visibleTo(ANONYMOUS_USER_ID, meta.id)
      case 'user':
        return storage.messages.visibleTo(binding.userId, meta.id)
      case 'group': {
        const groups = await storage.admin.listGroups()
        const group = groups.find((g) => g.id === binding.groupId)
        if (!group || group.memberIds.length === 0) return false
        for (const memberId of group.memberIds) {
          if (await storage.messages.visibleTo(memberId, meta.id)) return true
        }
        return false
      }
      default:
        return false
    }
  }

  /** Attempt loop: at-least-once, exponential backoff capped at maxDelayMs. */
  private async deliver(hook: WebhookRecord, meta: StoredMessageMeta): Promise<void> {
    const { logger } = this.opts
    const maxAttempts = Math.max(1, hook.maxAttempts)

    let url: URL
    try {
      url = new URL(hook.url)
    } catch {
      await this.record(hook, meta, 1, null, 'failed', `invalid webhook url: ${hook.url}`, null)
      return
    }
    // SSRF guard: only http(s) is ever dialed; the URL is operator-supplied
    // but a malformed/rotated row must never make us fetch another scheme.
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      await this.record(hook, meta, 1, null, 'failed', `refused non-http(s) scheme: ${url.protocol}`, null)
      logger?.warn({ webhookId: hook.id, url: hook.url }, 'webhook target scheme refused')
      return
    }
    // SSRF guard 2 (pentest PT-02): link-local targets are always refused.
    // Loopback/RFC1918 stay legal by design (zero-config self-test story —
    // see file header), but 169.254.0.0/16 is the cloud IMDS metadata range
    // and fe80::/10 its v6 cousin: dialing them can exfiltrate instance
    // credentials on shared hosts, so we never resolve-and-connect there.
    const blockReason = await blockedLinkLocal(url.hostname)
    if (blockReason) {
      await this.record(hook, meta, 1, null, 'failed', blockReason, null)
      logger?.warn({ webhookId: hook.id, url: hook.url }, blockReason)
      return
    }

    const bodyBuf = Buffer.from(JSON.stringify(webhookPayload(hook.id, meta)), 'utf8')
    const signature = hook.secret ? signPayload(hook.secret, bodyBuf) : null

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.stopping && attempt > 1) {
        await this.record(hook, meta, attempt, null, 'failed', 'delivery aborted by shutdown', null)
        return
      }
      const startedAt = Date.now()
      try {
        const statusCode = await postJson(url, bodyBuf, signature, this.opts.requestTimeoutMs ?? 10_000)
        const durationMs = Date.now() - startedAt
        if (statusCode >= 200 && statusCode < 300) {
          await this.record(hook, meta, attempt, statusCode, 'ok', null, durationMs)
          return
        }
        await this.record(hook, meta, attempt, statusCode, 'failed', `HTTP ${statusCode}`, durationMs)
      } catch (err) {
        const durationMs = Date.now() - startedAt
        await this.record(hook, meta, attempt, null, 'failed', err instanceof Error ? err.message : String(err), durationMs)
      }
      if (attempt < maxAttempts) {
        const base = this.opts.baseDelayMs ?? 1000
        const cap = this.opts.maxDelayMs ?? 30_000
        await this.sleep(Math.min(cap, base * 2 ** (attempt - 1)))
      }
    }
    logger?.warn({ webhookId: hook.id, messageId: meta.id, attempts: maxAttempts }, 'webhook delivery exhausted')
  }

  private async record(
    hook: WebhookRecord,
    meta: StoredMessageMeta,
    attempt: number,
    statusCode: number | null,
    status: 'ok' | 'failed',
    error: string | null,
    durationMs: number | null,
  ): Promise<void> {
    try {
      await this.opts.storage.admin.recordDelivery({
        webhookId: hook.id,
        messageId: meta.id,
        attempt,
        statusCode,
        status,
        error,
        durationMs,
      })
    } catch (err) {
      this.opts.logger?.error({ err: String(err), webhookId: hook.id }, 'delivery log write failed')
    }
  }

  /** Backoff sleep that resolves early once stop() has been requested. */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer)
        this.sleepFinishers.delete(finish)
        resolve()
      }
      const timer = setTimeout(finish, ms)
      timer.unref?.()
      this.sleepFinishers.add(finish)
    })
  }
}

/** POST the signed body; resolves with the response status code, rejects on transport failure. */
function postJson(url: URL, body: Buffer, signature: string | null, timeoutMs: number): Promise<number> {
  const transport = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(body.length),
          'user-agent': 'mailcollect-webhooks/1',
          ...(signature ? { 'x-mailcollect-signature': signature } : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        // Drain so the socket can close; the body is not retained.
        res.on('data', () => undefined)
        res.on('end', () => resolve(res.statusCode ?? 0))
        res.on('error', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error(`webhook request timed out after ${timeoutMs}ms`))
    })
    req.on('error', reject)
    req.end(body)
  })
}
