// SmtpListener — the SMTP capture server (smtp-server) wired to the storage
// and bus seams. Protocol edge: nothing a client sends may crash the process.
//
// Limits enforced at SMTP level (PROJECT_NOTES: reject over-limit, not after
// accept):
//   - size: smtp-server's SIZE extension (552 at MAIL FROM when declared,
//     552 after DATA when not declared; the connection stays alive)
//   - maxRecipients: built-in (452 on the RCPT that crosses the limit)
//
// STARTTLS: opportunistic. Cert/key come from SMTP_TLS_CERT / SMTP_TLS_KEY
// env vars read HERE, not via AppEnv: the AppEnv/contracts seam is frozen for
// this wave (integrator-owned) and adding fields there is out of scope — this
// is the documented fallback of the task brief.
//
// AUTH: SMTP_AUTH=true requires AUTH (PLAIN/LOGIN) against the users store
// (argon2id hashes via @node-rs/argon2, same verifier as the login route).
// allowInsecureAuth is left ON because the catcher's default bind is
// 127.0.0.1 and dev mailers speak plain SMTP; team deployments are expected
// to set SMTP_TLS_CERT/KEY so AUTH rides STARTTLS. StoredMessageMeta has no
// ingestUserId (contract change request) — the authenticated user is logged
// on the session, not persisted per message.
import { readFileSync } from 'node:fs'
import type { Socket } from 'node:net'
import { SMTPServer, type SMTPServerAuthentication, type SMTPServerDataStream, type SMTPServerOptions, type SMTPServerSession } from 'smtp-server'
import { verify as verifyArgon2 } from '@node-rs/argon2'
import type { AppEnv, EventBus } from '../contracts.js'
import type { StorageHandles } from '../storage/index.js'
import { ingestMessage, type Envelope, type IngestLogger } from './ingest.js'
import { chaosHits, parseChaosConfig, type ChaosConfig } from './chaos.js'

export const DEFAULT_MAX_RECIPIENTS = 100

// Per-IP failed-AUTH throttle (deep-check #8), same shape as the POP3 throttle:
// 10 free failures per remote IP per 60 s window, then +250 ms per excess
// failure up to 3 s — on top of the argon2 verification cost — so SMTP_AUTH
// cannot be brute-forced at line speed when the SMTP port is reachable.
export const SMTP_AUTH_FAIL_WINDOW_MS = 60_000
export const SMTP_AUTH_FAIL_FREE = 10
export const SMTP_AUTH_FAIL_STEP_MS = 250
export const SMTP_AUTH_FAIL_MAX_MS = 3_000
export const SMTP_AUTH_FAIL_TRACKED_IPS = 1_000

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface SmtpListenerOptions {
  env: Pick<AppEnv, 'SMTP_HOST' | 'SMTP_PORT' | 'MAX_MESSAGE_SIZE' | 'SMTP_AUTH'>
  storage: Pick<StorageHandles, 'messages' | 'users' | 'files' | 'namespaces'>
  bus: EventBus
  logger: IngestLogger
  maxRecipients?: number
  /** PEM file paths; default: process.env.SMTP_TLS_CERT / SMTP_TLS_KEY. */
  tlsCertFile?: string
  tlsKeyFile?: string
  /** Chaos mode override; default: parseChaosConfig(process.env.SMTP_CHAOS). */
  chaos?: ChaosConfig | null
  /** Deterministic RNG for chaos tests; default Math.random. */
  chaosRng?: () => number
}

/** Read SMTP_MAX_RECIPIENTS (default DEFAULT_MAX_RECIPIENTS) from env. */
export function maxRecipientsFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number.parseInt(env.SMTP_MAX_RECIPIENTS ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_RECIPIENTS
}

interface SmtpError extends Error {
  responseCode?: number
}

function smtpError(code: number, message: string): SmtpError {
  const err: SmtpError = new Error(message)
  err.responseCode = code
  return err
}

export class SmtpListener {
  private readonly server: SMTPServer
  private readonly opts: SmtpListenerOptions
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly chaos: ChaosConfig | null
  private readonly chaosRng: () => number
  /** Live TCP sockets keyed `remoteAddress:remotePort` (chaos drop needs the raw socket). */
  private readonly sockets = new Map<string, Socket>()
  private started = false
  private actualPort = 0

  constructor(opts: SmtpListenerOptions) {
    this.opts = opts
    const { env } = opts
    this.chaos = opts.chaos !== undefined ? opts.chaos : parseChaosConfig(process.env.SMTP_CHAOS)
    this.chaosRng = opts.chaosRng ?? Math.random

    const certFile = opts.tlsCertFile ?? process.env.SMTP_TLS_CERT
    const keyFile = opts.tlsKeyFile ?? process.env.SMTP_TLS_KEY
    let tls: { cert: string; key: string } | null = null
    if (certFile && keyFile) {
      try {
        tls = { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8') }
      } catch (err) {
        opts.logger.error({ err: String(err), certFile }, 'SMTP TLS cert/key unreadable, STARTTLS disabled')
      }
    }

    // maxRecipients and rejectOversized are honored by smtp-server 3.21 at
    // runtime but missing from @types/smtp-server's SMTPServerOptions —
    // widened locally, no cast games. rejectOversized makes the server answer
    // 552 after DATA whenever the transfer crossed `size`, whatever onData
    // decided (we skip ingest in that case, see handleData).
    type ServerOptions = SMTPServerOptions & { maxRecipients?: number; rejectOversized?: boolean }
    const options: ServerOptions = {
      size: env.MAX_MESSAGE_SIZE,
      maxRecipients: opts.maxRecipients ?? maxRecipientsFromEnv(),
      rejectOversized: true,
      disableReverseLookup: true,
      hideDSN: true,
      closeTimeout: 2_000,
      logger: false, // smtp-server's own logging is noisy; we log at the seams
      onData: (stream, session, callback) => this.handleData(stream, session, callback),
      ...(tls ? { cert: tls.cert, key: tls.key } : {}),
    }

    if (this.chaos) {
      const chaos = this.chaos
      options.onMailFrom = (address, session, callback) => {
        void this.chaosMailFrom(chaos, address, session, callback)
      }
    }

    if (!env.SMTP_AUTH) {
      options.disabledCommands = ['AUTH', ...(tls ? [] : ['STARTTLS'])]
    } else {
      // Custom AUTH against the users store; PLAIN + LOGIN only.
      options.authMethods = ['PLAIN', 'LOGIN']
      options.allowInsecureAuth = true
      if (!tls) options.disabledCommands = ['STARTTLS']
      options.onAuth = (auth, session, callback) => {
        void this.handleAuth(auth, session, callback)
      }
    }

    this.server = new SMTPServer(options)
    // Chaos drop needs the raw socket; smtp-server sessions don't expose it, so
    // track accepted sockets by remote address+port (same tuple as the session).
    this.server.server.on('connection', (socket: Socket) => {
      const key = `${socket.remoteAddress ?? ''}:${socket.remotePort ?? ''}`
      this.sockets.set(key, socket)
      socket.on('close', () => this.sockets.delete(key))
    })
    // An unhandled 'error' event would take the process down; log and move on.
    this.server.on('error', (err: SmtpError) => {
      this.opts.logger.warn({ err: err?.message, code: err?.responseCode }, 'smtp server error (contained)')
    })
  }

  private chaosSocket(session: SMTPServerSession): Socket | undefined {
    const candidates = [
      `${session.remoteAddress}:${session.remotePort}`,
      `${session.remoteAddress}:${session.remotePort}`.replace(/^::ffff:/, ''),
    ]
    for (const key of candidates) {
      const s = this.sockets.get(key)
      if (s) return s
    }
    return undefined
  }

  private async chaosMailFrom(
    chaos: ChaosConfig,
    address: { address?: string },
    session: SMTPServerSession,
    callback: (err?: Error | null) => void,
  ): Promise<void> {
    if (chaosHits(this.chaosRng, chaos.permfail)) {
      this.opts.logger.warn({ fault: 'permfail', from: address.address, id: session.id }, 'smtp chaos injected')
      callback(smtpError(550, 'Error: chaos permanent rejection'))
      return
    }
    if (chaosHits(this.chaosRng, chaos.slow)) {
      this.opts.logger.warn({ fault: 'slow', slowMs: chaos.slowMs, id: session.id }, 'smtp chaos injected')
      await sleepMs(chaos.slowMs)
    }
    callback()
  }

  /** Start listening; port 0 is honored and the real port is exposed. */
  start(): Promise<{ host: string; port: number }> {
    if (this.started) return Promise.resolve({ host: this.opts.env.SMTP_HOST, port: this.actualPort })
    this.started = true
    return new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.opts.env.SMTP_PORT, this.opts.env.SMTP_HOST, () => {
        const address = this.server.server.address()
        this.actualPort = typeof address === 'object' && address ? address.port : this.opts.env.SMTP_PORT
        resolve({ host: this.opts.env.SMTP_HOST, port: this.actualPort })
      })
    })
  }

  get port(): number {
    return this.actualPort
  }

  /** Graceful close: stop accepting, let in-flight ingests land, then return. */
  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => {
        void Promise.allSettled(Array.from(this.inflight)).then(() => resolve())
      })
    })
  }

  // ---------------- handlers ----------------

  /** Failed AUTH attempts per remote IP: { hits in the current 60 s window }. */
  private readonly authFails = new Map<string, { hits: number; windowStart: number }>()

  /** Register a failure for `ip` and return the extra delay its 535 deserves. */
  private authFailDelayMs(ip: string): number {
    const now = Date.now()
    if (this.authFails.size > SMTP_AUTH_FAIL_TRACKED_IPS) {
      for (const [key, rec] of this.authFails) {
        if (now - rec.windowStart > SMTP_AUTH_FAIL_WINDOW_MS) this.authFails.delete(key)
      }
    }
    const rec = this.authFails.get(ip)
    if (!rec || now - rec.windowStart > SMTP_AUTH_FAIL_WINDOW_MS) {
      this.authFails.set(ip, { hits: 1, windowStart: now })
      return 0
    }
    rec.hits += 1
    const over = rec.hits - SMTP_AUTH_FAIL_FREE
    return over > 0 ? Math.min(over * SMTP_AUTH_FAIL_STEP_MS, SMTP_AUTH_FAIL_MAX_MS) : 0
  }

  private async handleAuth(
    auth: SMTPServerAuthentication,
    session: SMTPServerSession,
    callback: (err: Error | null | undefined, response?: { user?: unknown }) => void,
  ): Promise<void> {
    const username = (auth.username ?? '').trim()
    const password = typeof auth.password === 'string' ? auth.password : ''
    const remote = session.remoteAddress ?? 'unknown'
    const fail = async (): Promise<void> => {
      const delay = this.authFailDelayMs(remote)
      this.opts.logger.warn({ user: username, remote, throttledMs: delay }, 'smtp auth failed')
      if (delay > 0) await sleepMs(delay)
      callback(smtpError(535, 'Error: authentication failed'))
    }
    if (!username || !password) return fail()
    try {
      const user = await this.opts.storage.users.getUserByEmail(username)
      if (!user || !user.enabled) return fail()
      const ok = await verifyArgon2(user.passwordHash, password).catch(() => false)
      if (!ok) return fail()
      this.opts.logger.info({ userId: user.id, id: session.id }, 'smtp auth ok')
      // session.user rides into the session; see ingestUserId note up top.
      callback(null, { user: { username, userId: user.id } })
    } catch (err) {
      this.opts.logger.error({ err: String(err) }, 'smtp auth handler failure')
      callback(smtpError(451, 'Error: authentication temporarily unavailable'))
    }
  }

  /** Buffer the DATA stream (bounded by MAX_MESSAGE_SIZE), then ingest. */
  private handleData(
    stream: SMTPServerDataStream,
    session: SMTPServerSession,
    callback: (err?: Error | null, message?: string | string[]) => void,
  ): void {
    // Chaos mode — drop the connection before DATA is accepted (no reply).
    if (this.chaos && chaosHits(this.chaosRng, this.chaos.drop)) {
      this.opts.logger.warn({ fault: 'drop', id: session.id }, 'smtp chaos injected')
      const sock = this.chaosSocket(session)
      if (sock) sock.destroy()
      else void session
      return
    }
    const max = this.opts.env.MAX_MESSAGE_SIZE
    const chunks: Buffer[] = []
    let total = 0

    stream.on('error', (err: Error) => {
      this.opts.logger.warn({ err: err.message, id: session.id }, 'smtp DATA stream error')
      callback(smtpError(451, 'Error: message transfer failed'))
    })

    stream.on('data', (chunk: Buffer) => {
      // Once over the limit, stop buffering but keep draining — smtp-server
      // replies 552 itself when the transaction ends oversized.
      if (stream.sizeExceeded) return
      total += chunk.length
      if (total > max) {
        stream.sizeExceeded = true
        return
      }
      chunks.push(chunk)
    })

    stream.on('end', () => {
      if (stream.sizeExceeded || total > max) {
        this.opts.logger.info({ bytes: total, limit: max, id: session.id }, 'smtp rejected oversized message')
        // No err: the built-in oversized branch answers 552 exactly once.
        callback()
        return
      }
      // Chaos mode — temporary failure AFTER DATA (451: sender should retry).
      if (this.chaos && chaosHits(this.chaosRng, this.chaos.tempfail)) {
        this.opts.logger.warn({ fault: 'tempfail', bytes: total, id: session.id }, 'smtp chaos injected')
        // Defer to a microtask: smtp-server's onData wrapper attaches its own
        // 'end' listener after ours, so a synchronous callback inside this
        // event handler would race and never send the reply.
        queueMicrotask(() => callback(smtpError(451, 'Error: chaos temporary failure, try again later')))
        return
      }
      const envelope: Envelope = {
        from: session.envelope.mailFrom ? String(session.envelope.mailFrom.address ?? '') : '',
        rcptTo: session.envelope.rcptTo.map((r) => String(r.address ?? '')),
      }
      const raw = Buffer.concat(chunks)
      const run = ingestMessage(
        { files: this.opts.storage.files, messages: this.opts.storage.messages, bus: this.opts.bus, logger: this.opts.logger, namespaces: this.opts.storage.namespaces },
        raw,
        envelope,
      ).then((meta) => {
        const user = typeof session.user === 'object' && session.user ? String(session.user.userId ?? '') : ''
        this.opts.logger.info({ id: meta.id, bytes: raw.length, user, id2: session.id }, 'smtp message ingested')
        callback(null, `OK: message ${meta.id} accepted`)
      }).catch((err: Error) => {
        this.opts.logger.error({ err: err.message, id: session.id }, 'smtp ingest failed')
        const isParse = /parse|invalid|unexpected/i.test(err.message)
        callback(isParse ? smtpError(552, 'Error: message could not be parsed') : smtpError(451, 'Error: message could not be stored'))
      })
      this.inflight.add(run)
      void run.finally(() => this.inflight.delete(run))
    })
  }
}
