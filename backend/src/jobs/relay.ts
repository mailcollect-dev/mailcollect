// SmtpRelayReleaser — the real Releaser behind POST /messages/:id/release
// (PROJECT_NOTES: Mailpit Parity -> Message release: Forward + Replay).
//
//  * replay  — re-injects the ORIGINAL raw MIME bytes through the minimal
//    node:net SMTP client (jobs/smtp-client.ts) into the instance's own SMTP
//    listener, so the full ingest path runs again and the replay lands as a
//    NEW message row (duplicate Message-IDs are separate rows by design).
//  * forward — same client against the shared outbound relay, MC_FORWARD_RELAY
//    ("host:port"), delivering the original content under a NEW envelope to
//    the requested recipients. Off by default: with no relay configured the
//    call answers 503 UPSTREAM_UNAVAILABLE, exactly like the previous default
//    UnavailableReleaser, so the route contract never changes.
//
// Audit: the release route (api/routes/messages.ts) already writes the
// message.release.<mode> audit entry (success AND failure) around every
// Releaser call — the relay deliberately does NOT log audits itself.
import type { FileStore, StoredMessageMeta } from '../contracts.js'
import { ApiError } from '../api/errors.js'
import type { Releaser } from '../api/releaser.js'
import { sendRawMail, SmtpSendError } from './smtp-client.js'
import type { JobsLogger } from './retention.js'

export interface RelayAddress {
  host: string
  port: number
}

export interface RelayReleaserOptions {
  files: FileStore
  /** Where replay re-enters: the instance's own SMTP listener. A getter so
   *  a port-0 listener resolves to its real port after start. */
  local: RelayAddress | (() => RelayAddress)
  /** Shared outbound relay ('host:port' via MC_FORWARD_RELAY); null = off. */
  forwardRelay?: RelayAddress | null
  logger?: JobsLogger
  timeoutMs?: number
}

/** Parse MC_FORWARD_RELAY ('host:port'); unset/blank/malformed -> null (off). */
export function parseForwardRelay(value: string | undefined): RelayAddress | null {
  const raw = value?.trim()
  if (!raw) return null
  const colon = raw.lastIndexOf(':')
  if (colon <= 0) return null
  const host = raw.slice(0, colon)
  const port = Number(raw.slice(colon + 1))
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null
  return { host, port }
}

/** Replay fallback envelope when the original carried no header recipients —
 *  the SMTP transaction needs at least one RCPT; header To: still drives the
 *  stored `to`, so this address only rides the envelope. */
const REPLAY_FALLBACK_RCPT = 'postmaster@mailcollect.invalid'

export class SmtpRelayReleaser implements Releaser {
  private readonly opts: RelayReleaserOptions

  constructor(opts: RelayReleaserOptions) {
    this.opts = opts
  }

  /** Replay: original bytes, original envelope, back through our own listener. */
  async replay(meta: StoredMessageMeta): Promise<void> {
    const raw = await this.readRaw(meta)
    const rcpt = meta.to.length ? meta.to : meta.cc.length ? meta.cc : meta.bcc.length ? meta.bcc : [REPLAY_FALLBACK_RCPT]
    const target = typeof this.opts.local === 'function' ? this.opts.local() : this.opts.local
    await this.send({ ...target, mailFrom: meta.from, rcptTo: rcpt, raw }, 'replay')
  }

  /** Forward: original content under a NEW envelope to `to`, via the relay. */
  async forward(meta: StoredMessageMeta, to: string[]): Promise<void> {
    const relay = this.opts.forwardRelay ?? null
    if (!relay) {
      throw new ApiError(
        503,
        'UPSTREAM_UNAVAILABLE',
        'forward relay is not configured: set MC_FORWARD_RELAY=host:port to enable forwarding',
      )
    }
    const raw = await this.readRaw(meta)
    await this.send({ ...relay, mailFrom: meta.from || 'mailcollect@localhost', rcptTo: to, raw }, 'forward')
  }

  private async readRaw(meta: StoredMessageMeta): Promise<Buffer> {
    try {
      return await this.opts.files.readRaw(meta.rawPath)
    } catch (err) {
      throw new ApiError(409, 'NOT_FOUND', `raw payload missing for message ${meta.id}: ${String(err)}`)
    }
  }

  /** Client failures become UPSTREAM_UNAVAILABLE so the route's error
   *  envelope and audit 'failed' entry stay uniform across release modes. */
  private async send(
    target: RelayAddress & { mailFrom: string; rcptTo: string[]; raw: Buffer },
    mode: 'replay' | 'forward',
  ): Promise<void> {
    const { logger, timeoutMs } = this.opts
    try {
      await sendRawMail({
        host: target.host,
        port: target.port,
        mailFrom: target.mailFrom,
        rcptTo: target.rcptTo,
        raw: target.raw,
        timeoutMs,
      })
      logger?.info({ mode, upstream: `${target.host}:${target.port}` }, 'message release delivered')
    } catch (err) {
      const detail = err instanceof SmtpSendError ? err.message : String(err)
      logger?.warn({ mode, upstream: `${target.host}:${target.port}`, err: detail }, 'message release failed')
      throw new ApiError(502, 'UPSTREAM_UNAVAILABLE', `${mode} failed: ${detail}`)
    }
  }
}
