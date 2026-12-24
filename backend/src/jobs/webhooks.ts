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
import { isIP } from 'node:net'
import type { StoredMessageMeta, RulesEngine } from '../contracts.js'
import type { InProcessEventBus } from '../core/index.js'
import { emailFromMeta } from '../api/context.js'
import { blockedHost, createGuardedLookup } from './net-guard.js'
import { ANONYMOUS_USER_ID } from '../storage/constants.js'
import type { WebhookBinding, WebhookRecord } from '../storage/admin.store.js'
import type { StorageHandles } from '../storage/index.js'
import type { JobsLogger } from './retention.js'

export interface WebhookWorkerOptions {
  storage: Pick<StorageHandles, 'admin' | 'messages' | 'users'>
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
      htmlBody: meta.htmlBody ?? '',
      headers: meta.headers ?? {},
    },
  }
}

/** X-MailCollect-Signature: hex HMAC-SHA256 of the body with the webhook secret. */
export function signPayload(secret: string, body: Buffer): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

// ---------------------------------------------------------------------------
// link-local classification (PT-02 + deep-check fix: alternate IPv6 spellings
// of 169.254.169.254 used to slip past the string regexes — e.g. the IPv4-mapped
// literal `http://[::ffff:169.254.169.254]/` normalises to `[::ffff:a9fe:a9fe]`)
// ---------------------------------------------------------------------------

/** True when a dotted-quad IPv4 literal is in 169.254.0.0/16. */
function isLinkLocalV4(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return false
  return Number(m[1]) === 169 && Number(m[2]) === 254
}

/** Expand an IPv6 literal (incl. `::`, zone id, and dotted-quad tail) to 8 16-bit groups. */
function ipv6Groups(raw: string): number[] | null {
  let text = raw.replace(/%.*$/, '')
  // dotted-quad tail, e.g. ::ffff:169.254.169.254 -> ::ffff:a9fe:a9fe
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (v4) {
    const o = v4.slice(1).map(Number)
    if (o.some((n) => n > 255)) return null
    text = text.slice(0, v4.index) + `${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parse = (s: string): number[] => (s === '' ? [] : s.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)))
  const left = parse(halves[0] ?? '')
  const right = halves.length === 2 ? parse(halves[1] ?? '') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = halves.length === 2 ? [...left, ...Array<number>(missing).fill(0), ...right] : left
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null
  return groups
}

/**
 * True when an IP literal (v4 or v6, canonical or expanded) is link-local:
 * 169.254.0.0/16, fe80::/10, or an IPv6 form embedding a link-local IPv4 —
 * IPv4-mapped ::ffff:0:0/96, NAT64 64:ff9b::/96, 6to4 2002::/16, IPv4-compatible ::/96.
 */
export function isLinkLocalAddress(address: string): boolean {
  const a = address.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(a) === 4) return isLinkLocalV4(a)
  if (isIP(a) !== 6) return false
  const g = ipv6Groups(a)
  if (!g) return false
  if ((g[0]! & 0xffc0) === 0xfe80) return true // fe80::/10
  const embedded = (hi: number, lo: number): boolean =>
    isLinkLocalV4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`)
  // ::ffff:0:0/96 (IPv4-mapped) and deprecated ::/96 (IPv4-compatible)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) {
    return embedded(g[6]!, g[7]!)
  }
  // 64:ff9b::/96 (NAT64 well-known prefix) and 2002::/16 (6to4)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return embedded(g[6]!, g[7]!)
  }
  if (g[0] === 0x2002) return embedded(g[1]!, g[2]!)
  return false
}

/**
 * SSRF guard 2 helper (pentest PT-02): returns a refusal reason when the
 * target hostname is (or resolves to) a link-local address — the cloud
 * instance-metadata range 169.254.0.0/16, fe80::/10, or the GCE metadata
 * name. IPv6 spellings that embed such an IPv4 are recognised too (mapped,
 * NAT64, 6to4, IPv4-compatible). DNS resolution failures are NOT blocked here
 * (delivery just fails downstream). Loopback/RFC1918 are intentionally not
 * covered — legal by design for the zero-config self-test story.
 */
export async function blockedLinkLocal(hostname: string): Promise<string | null> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'metadata.google.internal') return 'refused link-local metadata host'
  if (isLinkLocalAddress(host)) return `refused link-local target: ${host}`
  let addrs: { address: string }[]
  try {
    addrs = await lookup(host, { all: true })
  } catch {
    return null
  }
  for (const { address } of addrs) {
    if (isLinkLocalAddress(address)) return `refused: ${host} resolves to link-local ${address}`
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
    const messageNs = meta.namespaceId ?? 'default'
    for (const hook of webhooks) {
      if (!hook.enabled) continue
      // Namespace scoping (post-v1 namespaces): a webhook only sees messages
      // of the namespace it was created in.
      if ((hook.namespaceId ?? 'default') !== messageNs) continue
      // Personal webhook: only fires for messages visible to an active owner.
      // (VH-06: a disabled account must not keep receiving mail through its
      // webhooks.)
      if (hook.ownerUserId) {
        let owner = null
        try {
          owner = await this.opts.storage.users.getUserById(hook.ownerUserId)
        } catch {
          owner = null
        }
        if (!owner || !owner.enabled) continue
        if (!(await this.opts.storage.messages.visibleTo(hook.ownerUserId, meta.id))) continue
      }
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
    // VH-02: personal webhooks are user-controlled — refuse every non-public
    // target (loopback/RFC1918/link-local/ULA) and pin the validated DNS
    // answer. Admin webhooks keep the documented loopback self-test allowance
    // but are DNS-pinned so a rebind cannot reach link-local.
    const personal = Boolean(hook.ownerUserId)
    const hostBlock = personal
      ? await blockedHost(url.hostname, { blockPrivate: true })
      : await blockedHost(url.hostname, { blockPrivate: false })
    if (hostBlock) {
      await this.record(hook, meta, 1, null, 'failed', hostBlock.reason, null)
      logger?.warn({ webhookId: hook.id, url: hook.url }, hostBlock.reason)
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
        const statusCode = await postJson(url, bodyBuf, signature, this.opts.requestTimeoutMs ?? 10_000, personal)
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
function postJson(url: URL, body: Buffer, signature: string | null, timeoutMs: number, blockPrivate = false): Promise<number> {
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
        // DNS-pinned connect: resolve once, refuse non-public (personal) /
        // link-local (all) answers, and connect to the validated address.
        lookup: createGuardedLookup({ blockPrivate }),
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
