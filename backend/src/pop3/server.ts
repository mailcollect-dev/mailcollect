// Pop3Listener — a minimal but honest RFC 1939 POP3 server on node:net
// (zero new dependencies, protocol implemented directly).
//
// Mailbox view: a logged-in user sees exactly the messages
// MessageStore.list scopes for them — visibility rules applied at query
// time, soft-deletes excluded. UIDL = the message's storage id (unique,
// stable, POP3-token-safe).
//
// Decisions (v1, noted per the task brief):
//  * Plaintext only. STLS and APOP are answered with -ERR and NOT supported:
//    the default bind is 127.0.0.1 for local/dev use; POP3S (port 995) is
//    documented as a TLS-terminating reverse proxy (stunnel / nginx stream)
//    in front of POP3_HOST:POP3_PORT — the Mailpit-style deployment shape.
//    USER/PASS rides the account password, verified with argon2 against the
//    users store (same verifier as HTTP login), disabled users refused.
//    The shared `anonymous` identity keeps an unusable sentinel hash, so
//    anonymous POP3 access would need per-POP3 credentials (users-wave
//    contract change request) — out of scope here.
//  * DELE is POP3-VIEW ONLY: marks are session-scoped (RSET unmarks), and
//    QUIT commits them into an in-process per-user registry (Pop3Deletion-
//    Registry) that hides those messages from later POP3 sessions. Server-
//    state is never touched — REST/UI still show the message — and the
//    registry is not persisted across restarts. A restart restores the full
//    view by design: the catcher's DB is the source of truth, IMAP later
//    brings real mailbox semantics.
//  * RETR dot-stuffs body lines that begin with '.' (RFC 1939 §3). The brief
//    assumed RETR needed no stuffing; without it a raw body line starting
//    with '.' would break <CRLF>.<CRLF> framing and corrupt every later
//    response. Fixture/raw messages without such lines (the normal case)
//    still come out byte-identical. A lone trailing LF is normalized to a
//    CRLF boundary before the final dot.
//  * LIST/STAT/UIDL/RSET/+OK octets report the POST-dot-stuffing size — the
//    exact octet count a client will read back on RETR (critic F1: a trusting
//    client must never under-read a stuffed body). The mailbox snapshot
//    recomputes each size at login (see loadPop3Mailbox); sizes are identical
//    to the raw size whenever no body line starts with '.'.
//  * Resilience: every command line is handled under try/catch, unknown
//    verbs get -ERR, command lines are capped at RFC's 512 bytes, idle
//    connections are dropped (POP3_TIMEOUT_MIN, default 10) and concurrent
//    sessions are capped (POP3_MAX_CONNECTIONS, default 64). Nothing a
//    client sends may crash the process.
//  * Auth brute-force brake (critic A1, LOW): failed USER/PASS attempts are
//    tracked per remote IP (60s window); past AUTH_FAIL_FREE failures each
//    further -ERR is delayed (250ms per excess, capped at 3s). No lockout,
//    no crash — just a costlier guessing loop on top of the argon2 cost.

import { createServer, type Server, type Socket } from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import { verify as verifyArgon2 } from '@node-rs/argon2'
import type { StorageHandles } from '../storage/index.js'
import { ANONYMOUS_EMAIL, ANONYMOUS_USER_ID } from '../storage/constants.js'
import { loadPop3Mailbox, Pop3DeletionRegistry, type Pop3MailboxEntry } from './mailbox.js'
import { dotStuff, dotStuffLine, joinCrlf, splitEolLines } from './wire.js'

export interface Pop3Logger {
  info(obj: Record<string, unknown>, msg?: string): void
  warn(obj: Record<string, unknown>, msg?: string): void
  error(obj: Record<string, unknown>, msg?: string): void
}

export interface Pop3ListenerOptions {
  host: string
  /** 0 is honored (ephemeral); POP3_PORT=0 meaning "disabled" lives in config.ts. */
  port: number
  timeoutMin?: number
  maxConnections?: number
  storage: Pick<StorageHandles, 'messages' | 'users' | 'files'>
  logger: Pop3Logger
}

type SessionState = 'auth' | 'transaction'

/** POP3 USER names accepted for the shared anonymous credential. */
function isAnonymousLoginName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === ANONYMOUS_EMAIL || lower === 'anonymous'
}

interface Pop3Session {
  socket: Socket
  buf: Buffer
  state: SessionState
  pendingUser: string
  user: { id: string; email: string } | null
  mailbox: Pop3MailboxEntry[]
  /** Commands are processed strictly in order; one bad line never races the next. */
  tail: Promise<void>
  closed: boolean
}

/** RFC 1939 §4: commands are limited to 512 characters including CRLF. */
const MAX_COMMAND_BYTES = 512
const MAX_UNFRAMED_BYTES = 8192
const DEFAULT_TIMEOUT_MIN = 10
const DEFAULT_MAX_CONNECTIONS = 64

// A1 throttle tuning (see Pop3Listener.failLogin): 10 free failures per IP
// per window, +250ms per excess up to 3s per -ERR. Guessing cost past the
// budget lands between ~0.25-3s per try *on top of* the argon2 verification.
const AUTH_FAIL_WINDOW_MS = 60_000
const AUTH_FAIL_FREE = 10
const AUTH_FAIL_STEP_MS = 250
const AUTH_FAIL_MAX_MS = 3_000
const AUTH_FAIL_TRACKED_IPS = 1_000

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export class Pop3Listener {
  private readonly opts: Pop3ListenerOptions
  private readonly timeoutMs: number
  private readonly maxConnections: number
  private readonly sessions = new Set<Pop3Session>()
  private readonly deletions = new Pop3DeletionRegistry()
  private server?: Server
  private actualPort = 0

  constructor(opts: Pop3ListenerOptions) {
    this.opts = opts
    this.timeoutMs = (opts.timeoutMin ?? DEFAULT_TIMEOUT_MIN) * 60_000
    this.maxConnections = opts.maxConnections ?? DEFAULT_MAX_CONNECTIONS
  }

  /** Start listening; port 0 is honored and the real port is exposed. */
  start(): Promise<{ host: string; port: number }> {
    if (this.server) return Promise.resolve({ host: this.opts.host, port: this.actualPort })
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => this.onConnection(socket))
      this.server = server
      server.once('error', reject)
      server.on('error', (err: Error) => {
        this.opts.logger.warn({ err: err.message }, 'pop3 server error (contained)')
      })
      server.listen(this.opts.port, this.opts.host, () => {
        const address = server.address()
        this.actualPort = typeof address === 'object' && address ? address.port : this.opts.port
        resolve({ host: this.opts.host, port: this.actualPort })
      })
    })
  }

  get port(): number {
    return this.actualPort
  }

  /** Graceful close: stop accepting, drop live sessions, then return. */
  stop(): Promise<void> {
    const server = this.server
    if (!server) return Promise.resolve()
    return new Promise((resolve) => {
      for (const s of this.sessions) {
        s.closed = true
        s.socket.destroy()
      }
      this.sessions.clear()
      server.close(() => resolve())
    })
  }

  // ---------------- per-IP failed-auth throttle (critic A1) ----------------

  /** Failed USER/PASS per remote IP, 60s sliding-start window. */
  private readonly authFails = new Map<string, { hits: number; windowStart: number }>()

  /** Register a failure for `ip` and return the extra delay its -ERR deserves. */
  private authFailDelayMs(ip: string): number {
    const now = Date.now()
    if (this.authFails.size > AUTH_FAIL_TRACKED_IPS) {
      for (const [key, rec] of this.authFails) {
        if (now - rec.windowStart > AUTH_FAIL_WINDOW_MS) this.authFails.delete(key)
      }
    }
    const rec = this.authFails.get(ip)
    if (!rec || now - rec.windowStart > AUTH_FAIL_WINDOW_MS) {
      this.authFails.set(ip, { hits: 1, windowStart: now })
      return 0
    }
    rec.hits += 1
    const over = rec.hits - AUTH_FAIL_FREE
    return over > 0 ? Math.min(over * AUTH_FAIL_STEP_MS, AUTH_FAIL_MAX_MS) : 0
  }

  /** Common failed-login answer; past the free budget the -ERR gets slower. */
  private async failLogin(s: Pop3Session, user: string): Promise<void> {
    const delay = this.authFailDelayMs(s.socket.remoteAddress ?? 'unknown')
    this.opts.logger.warn({ user, remote: s.socket.remoteAddress, throttledMs: delay }, 'pop3 auth failed')
    if (delay > 0) await sleepMs(delay)
    this.send(s, '-ERR login authentication failed')
  }

  // ---------------- connection plumbing ----------------

  private onConnection(socket: Socket): void {
    socket.setNoDelay(true)
    if (this.sessions.size >= this.maxConnections) {
      socket.write('-ERR pop3 server at connection limit, closing\r\n')
      socket.destroy()
      return
    }
    const s: Pop3Session = {
      socket,
      buf: Buffer.alloc(0),
      state: 'auth',
      pendingUser: '',
      user: null,
      mailbox: [],
      tail: Promise.resolve(),
      closed: false,
    }
    this.sessions.add(s)

    socket.setTimeout(this.timeoutMs)
    socket.on('timeout', () => {
      this.send(s, '-ERR connection idle, closing connection')
      this.closeSession(s)
    })
    socket.on('data', (chunk: Buffer) => this.onData(s, chunk))
    socket.on('error', (err: Error) => {
      this.opts.logger.warn({ err: err.message, remote: socket.remoteAddress }, 'pop3 connection error (contained)')
    })
    socket.on('close', () => {
      this.sessions.delete(s)
      // Marks from a session that quits via disconnect are discarded — RFC 1939:
      // deletions happen only when the transaction state ends via QUIT.
    })

    this.send(s, '+OK mailcollect POP3 server ready')
  }

  private onData(s: Pop3Session, chunk: Buffer): void {
    if (s.closed) return
    s.buf = Buffer.concat([s.buf, chunk])
    if (s.buf.length > MAX_UNFRAMED_BYTES) {
      this.send(s, '-ERR command line too long, closing connection')
      this.closeSession(s)
      s.socket.destroy()
      return
    }
    let idx: number
    while ((idx = s.buf.indexOf(0x0a)) !== -1) {
      let lineBuf = s.buf.subarray(0, idx)
      s.buf = s.buf.subarray(idx + 1)
      if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
        lineBuf = lineBuf.subarray(0, lineBuf.length - 1)
      }
      const text = lineBuf.toString('utf8')
      s.tail = s.tail
        .then(() => this.handleLine(s, text))
        .catch((err: unknown) => {
          this.opts.logger.error({ err: String(err) }, 'pop3 command crashed (contained)')
          this.send(s, '-ERR internal server error')
        })
    }
  }

  // ---------------- command dispatch ----------------

  private async handleLine(s: Pop3Session, line: string): Promise<void> {
    if (s.closed) return
    if (line.length === 0) return // tolerate bare CRLF (no RFC-defined verb)
    if (Buffer.byteLength(line, 'utf8') > MAX_COMMAND_BYTES) {
      this.send(s, '-ERR command line too long, closing connection')
      this.closeSession(s)
      return
    }
    const sp = line.indexOf(' ')
    const verb = (sp === -1 ? line : line.slice(0, sp)).toUpperCase()
    const arg = sp === -1 ? '' : line.slice(sp + 1)

    switch (verb) {
      // always legal (RFC 1939 + capability extension)
      case 'QUIT':
        return this.cmdQuit(s)
      case 'NOOP':
        return this.send(s, '+OK')
      case 'CAPA':
        return this.cmdCapa(s)
      case 'STLS':
        return this.send(s, '-ERR STLS not supported: front this plaintext listener with a TLS reverse proxy for POP3S')
      case 'APOP':
        return this.send(s, '-ERR APOP not supported (use USER/PASS)')

      // authorization state
      case 'USER':
        return this.cmdUser(s, arg)
      case 'PASS':
        return this.cmdPass(s, arg)

      // transaction state
      case 'STAT':
        return this.cmdStat(s)
      case 'LIST':
        return this.cmdList(s, arg)
      case 'UIDL':
        return this.cmdUidl(s, arg)
      case 'RETR':
        return this.cmdRetr(s, arg)
      case 'TOP':
        return this.cmdTop(s, arg)
      case 'DELE':
        return this.cmdDele(s, arg)
      case 'RSET':
        return this.cmdRset(s)

      default:
        return this.send(s, `-ERR unknown command '${verb}'`)
    }
  }

  private inTransaction(s: Pop3Session): boolean {
    if (s.state === 'transaction') return true
    this.send(s, '-ERR no transaction in progress (authentication required)')
    return false
  }

  private cmdUser(s: Pop3Session, arg: string): void {
    if (s.state !== 'auth') return this.send(s, '-ERR already authenticated')
    const name = arg.trim()
    if (!name) return this.send(s, '-ERR syntax error: USER requires a name')
    s.pendingUser = name
    this.send(s, '+OK user name accepted')
  }

  private async cmdPass(s: Pop3Session, arg: string): Promise<void> {
    if (s.state !== 'auth') return this.send(s, '-ERR already authenticated')
    if (!s.pendingUser) return this.send(s, "-ERR send a user name first (USER)")
    if (!arg) return this.failLogin(s, '(empty pass)')
    try {
      const pending = s.pendingUser.trim()
      // Shared anonymous credential (PROJECT_NOTES: POP3 — "per-user POP3
      // credentials + shared anonymous credential"): when POP3_ANONYMOUS_PASSWORD
      // is set, USER anonymous (or the anonymous identity email) + that shared
      // password opens the anonymous mailbox (visibility rules still apply).
      const anonPassword = process.env.POP3_ANONYMOUS_PASSWORD ?? ''
      if (anonPassword && isAnonymousLoginName(pending)) {
        const given = Buffer.from(arg)
        const expected = Buffer.from(anonPassword)
        const okAnon = given.length === expected.length && timingSafeEqual(given, expected)
        if (!okAnon) return this.failLogin(s, pending)
        s.mailbox = await loadPop3Mailbox(
          this.opts.storage.messages,
          this.opts.storage.files,
          ANONYMOUS_USER_ID,
          this.deletions.hiddenFor(ANONYMOUS_USER_ID),
        )
        s.user = { id: ANONYMOUS_USER_ID, email: ANONYMOUS_EMAIL }
        s.state = 'transaction'
        const totalAnon = s.mailbox.reduce((acc, e) => acc + e.octets, 0)
        this.opts.logger.info({ user: ANONYMOUS_EMAIL, messages: s.mailbox.length }, 'pop3 anonymous login ok')
        this.send(s, `+OK maildrop has ${s.mailbox.length} messages (${totalAnon} octets)`)
        return
      }
      const user = await this.opts.storage.users.getUserByEmail(pending)
      if (!user || !user.enabled) {
        return this.failLogin(s, s.pendingUser.trim())
      }
      // verifyArgon2 rejects on the non-argon2 sentinel hashes (locked system
      // users), which .catch() folds into a clean false.
      const ok = await verifyArgon2(user.passwordHash, arg).catch(() => false)
      if (!ok) {
        return this.failLogin(s, s.pendingUser.trim())
      }
      s.mailbox = await loadPop3Mailbox(
        this.opts.storage.messages,
        this.opts.storage.files,
        user.id,
        this.deletions.hiddenFor(user.id),
      )
      s.user = { id: user.id, email: user.email }
      s.state = 'transaction'
      const total = s.mailbox.reduce((acc, e) => acc + e.octets, 0)
      this.opts.logger.info({ user: user.email, messages: s.mailbox.length }, 'pop3 login ok')
      this.send(s, `+OK maildrop has ${s.mailbox.length} messages (${total} octets)`)
    } catch (err) {
      this.opts.logger.error({ err: String(err) }, 'pop3 login handler failure')
      this.send(s, '-ERR unable to open maildrop')
    }
  }

  private cmdStat(s: Pop3Session): void {
    if (!this.inTransaction(s)) return
    const active = s.mailbox.filter((e) => !e.deleted)
    const octets = active.reduce((acc, e) => acc + e.octets, 0)
    this.send(s, `+OK ${active.length} ${octets}`)
  }

  private cmdList(s: Pop3Session, arg: string): void {
    if (!this.inTransaction(s)) return
    if (arg) {
      const entry = this.entryFor(s, arg)
      if (!entry || entry.deleted) return this.send(s, '-ERR no such message')
      return this.send(s, `+OK ${entry.num} ${entry.octets}`)
    }
    const active = s.mailbox.filter((e) => !e.deleted)
    const octets = active.reduce((acc, e) => acc + e.octets, 0)
    this.send(s, `+OK ${active.length} ${octets}`)
    for (const e of active) s.socket.write(`${e.num} ${e.octets}\r\n`)
    s.socket.write('.\r\n')
  }

  private cmdUidl(s: Pop3Session, arg: string): void {
    if (!this.inTransaction(s)) return
    if (arg) {
      const entry = this.entryFor(s, arg)
      if (!entry || entry.deleted) return this.send(s, '-ERR no such message')
      return this.send(s, `+OK ${entry.num} ${dotStuffLine(entry.id)}`)
    }
    const active = s.mailbox.filter((e) => !e.deleted)
    this.send(s, `+OK ${active.length}`)
    for (const e of active) s.socket.write(`${e.num} ${dotStuffLine(entryUidl(e))}\r\n`)
    s.socket.write('.\r\n')
  }

  private async cmdRetr(s: Pop3Session, arg: string): Promise<void> {
    if (!this.inTransaction(s)) return
    const entry = this.entryFor(s, arg)
    if (!entry || entry.deleted) return this.send(s, '-ERR no such message')
    const raw = await this.readRaw(s, entry.id)
    if (!raw) return // readRaw already answered -ERR
    const stuffed = dotStuff(raw)
    // F1 (critic): announce exactly what the client is about to read — the
    // dot-stuffed byte count, matching the LIST/STAT size from the snapshot.
    this.send(s, `+OK ${stuffed.length} octets`)
    s.socket.write(stuffed)
    // <CRLF>.<CRLF> terminator: emit the dot on its own line, normalizing a
    // bare trailing LF to CRLF (raw bytes before it are untouched).
    const last = stuffed.length > 0 ? stuffed[stuffed.length - 1] : undefined
    if (last === 0x0a && stuffed[stuffed.length - 2] === 0x0d) {
      s.socket.write('.\r\n')
    } else {
      s.socket.write('\r\n.\r\n')
    }
  }

  private async cmdTop(s: Pop3Session, arg: string): Promise<void> {
    if (!this.inTransaction(s)) return
    const tokens = arg.trim().split(/\s+/)
    if (tokens.length !== 2 || !isDigits(tokens[0] ?? '') || !isDigits(tokens[1] ?? '')) {
      return this.send(s, '-ERR syntax error: TOP <msg> <lines>')
    }
    const entry = this.entryFor(s, tokens[0] ?? '')
    if (!entry || entry.deleted) return this.send(s, '-ERR no such message')
    const n = Number(tokens[1])
    const raw = await this.readRaw(s, entry.id)
    if (!raw) return // -ERR already sent
    const lines = splitEolLines(dotStuff(raw))
    const sep = lines.findIndex((l) => l.length === 0)
    const headers = sep === -1 ? lines : lines.slice(0, sep + 1)
    const body = sep === -1 ? [] : lines.slice(sep + 1)
    this.send(s, '+OK')
    s.socket.write(joinCrlf([...headers, ...body.slice(0, n)]))
    s.socket.write('.\r\n')
  }

  private cmdDele(s: Pop3Session, arg: string): void {
    if (!this.inTransaction(s)) return
    if (!isDigits(arg)) return this.send(s, '-ERR syntax error: DELE <msg>')
    const entry = this.entryFor(s, arg)
    if (!entry) return this.send(s, '-ERR no such message')
    if (entry.deleted) return this.send(s, `-ERR message ${entry.num} already deleted`)
    entry.deleted = true
    this.send(s, `+OK message ${entry.num} deleted`)
  }

  private cmdRset(s: Pop3Session): void {
    if (!this.inTransaction(s)) return
    for (const e of s.mailbox) e.deleted = false
    const total = s.mailbox.reduce((acc, e) => acc + e.octets, 0)
    this.send(s, `+OK maildrop has ${s.mailbox.length} messages (${total} octets)`)
  }

  private cmdQuit(s: Pop3Session): void {
    // Commit POP3-view deletions (registry is per-listener-process by design;
    // see Pop3DeletionRegistry). The messages themselves are untouched.
    if (s.user) {
      const ids = s.mailbox.filter((e) => e.deleted).map((e) => e.id)
      if (ids.length > 0) this.deletions.commit(s.user.id, ids)
    }
    this.send(s, '+OK mailcollect POP3 server signing off')
    this.closeSession(s)
  }

  private cmdCapa(s: Pop3Session): void {
    this.send(s, '+OK capability list follows')
    for (const cap of ['USER', 'UIDL', 'TOP', 'PIPELINING']) s.socket.write(`${cap}\r\n`)
    s.socket.write('.\r\n')
  }

  // ---------------- helpers ----------------

  private entryFor(s: Pop3Session, numArg: string): Pop3MailboxEntry | null {
    if (!isDigits(numArg)) return null
    const n = Number(numArg)
    if (n < 1 || n > s.mailbox.length) return null
    return s.mailbox[n - 1] ?? null
  }

  /** Raw bytes for RETR/TOP; answers -ERR itself and returns null on failure. */
  private async readRaw(s: Pop3Session, messageId: string): Promise<Buffer | null> {
    try {
      const meta = await this.opts.storage.messages.getDetail(messageId)
      if (!meta) {
        this.send(s, '-ERR no such message')
        return null
      }
      return await this.opts.storage.files.readRaw(meta.rawPath)
    } catch (err) {
      this.opts.logger.error({ err: String(err), messageId }, 'pop3 raw read failed')
      this.send(s, '-ERR message data unavailable')
      return null
    }
  }

  private send(s: Pop3Session, line: string): void {
    if (!s.closed) s.socket.write(`${line}\r\n`)
  }

  private closeSession(s: Pop3Session): void {
    if (s.closed) return
    s.closed = true
    s.socket.end()
  }
}

function isDigits(value: string): boolean {
  return /^\d+$/.test(value)
}

function entryUidl(entry: Pop3MailboxEntry): string {
  return entry.id
}
