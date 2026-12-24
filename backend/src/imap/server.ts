// ImapListener — an IMAP4rev1 server subset on node:net / node:tls, exposing
// each user's MailCollect mailbox to standard mail clients.
//
// Scope (documented in docs/IMAP.md):
//  * Capabilities: IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LITERAL+ UNSELECT
//    NAMESPACE ID SASL-IR AUTH=PLAIN ESEARCH CONDSTORE QRESYNC ENABLE SORT
//    THREAD=REFERENCES THREAD=ORDEREDSUBJECT (+ STARTTLS LOGINDISABLED before
//    TLS when certificates are configured). No keywords/BINARY/CATENATE/ACL.
//  * Mailboxes are MailCollect folders (INBOX/Starred/Archive + user folders);
//    see mailbox.ts for the UID / flag / EXPUNGE mapping decisions.
//  * Auth: LOGIN and AUTHENTICATE PLAIN against the users store (argon2, same
//    verifier as HTTP/POP3), disabled users refused, per-IP failure throttle
//    copied from the POP3 listener. The anonymous identity is reachable with
//    IMAP_ANONYMOUS_PASSWORD + username "anonymous" when that env var is set.
//  * TLS: plaintext listener (IMAP_PORT) with STARTTLS upgrade (RFC 3207,
//    default when IMAP_TLS_CERT/KEY are configured; pre-TLS auth refused with
//    LOGINDISABLED), plus optional implicit-TLS listener (IMAP_TLS_PORT).
//  * IDLE: new mail in the selected mailbox is announced from the in-process
//    bus (`message_ingested`), and NOOP re-syncs the selected mailbox.
//  * Literals: synchronizing {n} and non-synchronizing {n+} literals are
//    framed by the session reader; a literal larger than IMAP_MAX_MESSAGE_SIZE
//    is refused with NO [TOOBIG] and the connection is closed.
//  * SORT / THREAD (RFC 5256) and ESEARCH (RFC 4731) are implemented on top of
//    the shared search-key parser; APPEND honours the optional date-time and
//    is stored as the message's receivedAt (internaldate).

import { readFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { createSecureContext, createServer as createTlsServer, TLSSocket, type SecureContext } from 'node:tls'
import { verify as verifyArgon2 } from '@node-rs/argon2'
import type { Folder } from '@mailcollect/shared'
import type { EventBus, StoredMessageMeta } from '../contracts.js'
import type { StorageHandles } from '../storage/index.js'
import { ANONYMOUS_EMAIL, ANONYMOUS_USER_ID } from '../storage/constants.js'
import { constantTimeEqual } from '../storage/ids.js'
import { literalMarker, tokenizeFragment, TokenCursor, type Token } from './parser.js'
import { decodeUtf7, encodeUtf7 } from './utf7.js'
import * as mime from './mime.js'
import * as mb from './mailbox.js'

export interface ImapLogger {
  info(obj: Record<string, unknown>, msg?: string): void
  warn(obj: Record<string, unknown>, msg?: string): void
  error(obj: Record<string, unknown>, msg?: string): void
}

export interface ImapListenerOptions {
  host: string
  /** 0 is honored (ephemeral); IMAP_PORT=0 meaning "disabled" lives in config.ts. */
  port: number
  tlsPort?: number | null
  tlsCert?: string
  tlsKey?: string
  /** Offer STARTTLS on the plaintext port when certs are configured (default true). */
  starttls?: boolean
  timeoutMin?: number
  maxConnections?: number
  maxMessageSize?: number
  anonymousPassword?: string
  storage: mb.ImapStorage
  bus: EventBus
  logger: ImapLogger
}

type ImapState = 'notAuthenticated' | 'authenticated' | 'selected'

interface SelectedMailbox {
  folder: Folder
  uidvalidity: number
  uidnext: number
  highestmodseq: number
  readOnly: boolean
  entries: mb.ImapEntry[]
}

interface QresyncRequest {
  uidvalidity: number
  modseq: number
  knownUids: string | null
  seqMatch: { seqs: string; uids: string } | null
}

interface IdleState {
  resolve: () => void
}
interface AwaitLine {
  resolve: (line: string) => void
}

interface ImapSession {
  socket: Socket
  buf: Buffer
  tokens: Token[]
  pendingLiteral: number | null
  state: ImapState
  user: { id: string; email: string } | null
  selected: SelectedMailbox | null
  idle: IdleState | null
  awaitLine: AwaitLine | null
  tail: Promise<void>
  closed: boolean
  refreshing: boolean
  /** CONDSTORE enabled for this connection (RFC 7162 §3.1 enabling commands) */
  condstore: boolean
  /** QRESYNC enabled via ENABLE QRESYNC (implies condstore) */
  qresync: boolean
  /** True once the connection is running over TLS (implicit or STARTTLS) */
  secure: boolean
}

/** One inclusive numeric range from an IMAP sequence-set (already resolved: '*' → max). */
interface SeqRange {
  lo: number
  hi: number
}

/** Parse an IMAP sequence-set into inclusive ranges; null on syntax error. */
function parseSetRanges(text: string, max: number): SeqRange[] | null {
  const parts = text.split(',')
  if (text.trim() === '' || parts.some((p) => p.trim() === '')) return null
  const out: SeqRange[] = []
  for (const part of parts) {
    const range = part.split(':')
    if (range.length > 2) return null
    const parseNum = (v: string): number | null => {
      if (v === '*') return max
      if (!/^\d+$/.test(v)) return null
      const n = Number(v)
      return Number.isSafeInteger(n) && n >= 0 ? n : null
    }
    const a = parseNum(range[0]!.trim())
    if (a === null) return null
    let b = a
    if (range.length === 2) {
      const bb = parseNum(range[1]!.trim())
      if (bb === null) return null
      b = bb
    }
    if (a === 0 && b === 0) continue
    out.push({ lo: Math.min(a, b), hi: Math.max(a, b) })
  }
  return out
}

function rangesContain(ranges: SeqRange[], n: number): boolean {
  for (const r of ranges) if (n >= r.lo && n <= r.hi) return true
  return false
}

/**
 * QRESYNC message-sequence match data (RFC 7162 §3.2.5.2): pair the client's
 * ascending sequence-number and UID ranges; the largest UID in the matching
 * prefix is the floor below which no expunged UID needs reporting.
 */
function seqMatchFloor(seqRanges: SeqRange[], uidRanges: SeqRange[], entries: mb.ImapEntry[]): number {
  let si = 0
  let ui = 0
  let sVal = seqRanges[0]?.lo ?? 0
  let uVal = uidRanges[0]?.lo ?? 0
  let floor = 0
  let guard = 0
  while (si < seqRanges.length && ui < uidRanges.length && guard < 200_000) {
    guard += 1
    const entry = entries[sVal - 1]
    if (!entry || entry.uid !== uVal) break
    floor = uVal
    if (sVal < seqRanges[si]!.hi) sVal += 1
    else {
      si += 1
      sVal = seqRanges[si]?.lo ?? 0
    }
    if (uVal < uidRanges[ui]!.hi) uVal += 1
    else {
      ui += 1
      uVal = uidRanges[ui]?.lo ?? 0
    }
  }
  return floor
}

const DEFAULT_TIMEOUT_MIN = 30
const DEFAULT_MAX_CONNECTIONS = 64
const DEFAULT_MAX_MESSAGE_SIZE = 10 * 1024 * 1024
const MAX_LINE_BYTES = 64 * 1024 // a command line without a literal
const MAX_PREFIX_BYTES = 512 * 1024 // command token text accumulated across literals

const AUTH_FAIL_WINDOW_MS = 60_000
const AUTH_FAIL_FREE = 10
const AUTH_FAIL_STEP_MS = 250
const AUTH_FAIL_MAX_MS = 3_000
const AUTH_FAIL_TRACKED_IPS = 1_000

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

class BadCommand extends Error {}

type SearchPred = (e: mb.ImapEntry) => Promise<boolean> | boolean

interface SearchContext {
  entries: mb.ImapEntry[]
  byUid: boolean
  usedModseq: boolean
  getDetail: (id: string) => Promise<mb.ImapDetail | null>
}

function wireMailboxName(folder: Folder): string {
  if (folder.system && folder.name.toLowerCase() === 'inbox') return 'INBOX'
  return encodeUtf7(folder.name)
}

function wildcardRegex(pattern: string): RegExp {
  let re = '^'
  for (const ch of pattern) {
    if (ch === '*') re += '.*'
    else if (ch === '%') re += '[^/]*'
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  re += '$'
  return new RegExp(re, 'i')
}

function compactSet(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b)
  const parts: string[] = []
  let i = 0
  while (i < sorted.length) {
    const start = sorted[i]!
    let end = start
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) {
      end = sorted[i + 1]!
      i++
    }
    parts.push(start === end ? `${start}` : `${start}:${end}`)
    i++
  }
  return parts.join(',')
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function parseImapDate(value: string): number | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim())
  if (!m) return null
  const day = Number(m[1])
  const mon = MONTHS.indexOf(m[2]!.toLowerCase())
  const year = Number(m[3])
  if (mon < 0 || day < 1 || day > 31) return null
  return Date.UTC(year, mon, day)
}

function dayOfIso(iso: string): number {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/** RFC 5256 §2.3 base subject: strip leading [blobs] / Re:/Fwd: leaders and trailing (fwd) trailers. */
function baseSubject(subject: string): string {
  let s = subject.trim()
  for (;;) {
    const before = s
    s = s.replace(/^\s*\[[^\]]*\]\s*/, '')
    s = s.replace(/^\s*(?:re|fwd?|fw)\s*(?:\[[^\]]*\]\s*)?:\s*/i, '')
    s = s.trim()
    if (s === before) break
  }
  s = s.replace(/\s*\(fwd(?::[^)]*)?\)\s*$/i, '').trim()
  return s
}

/** Parse an IMAP APPEND date-time (RFC 3501 `"dd-Mon-yyyy HH:MM:SS +HHMM"`) to ISO-8601 UTC. */
function parseAppendDateTime(value: string): string | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value.trim())
  if (!m) return null
  const day = Number(m[1])
  const mon = MONTHS.indexOf(m[2]!.toLowerCase())
  const year = Number(m[3])
  const hh = Number(m[4])
  const mm = Number(m[5])
  const ss = Number(m[6])
  if (mon < 0 || day < 1 || day > 31 || hh > 23 || mm > 59 || ss > 59) return null
  const sign = m[7] === '+' ? 1 : -1
  const offMin = Number(m[8]) * 60 + Number(m[9])
  const utcMs = Date.UTC(year, mon, day, hh, mm, ss) - sign * offMin * 60_000
  if (!Number.isFinite(utcMs)) return null
  return new Date(utcMs).toISOString()
}

export class ImapListener {
  private readonly opts: ImapListenerOptions
  private readonly timeoutMs: number
  private readonly maxConnections: number
  private readonly maxMessageSize: number
  private readonly sessions = new Set<ImapSession>()
  private server?: Server
  private tlsServer?: Server
  private actualPort = 0
  private actualTlsPort = 0
  private readonly authFails = new Map<string, { hits: number; windowStart: number }>()
  private readonly ingestHandler: (payload: { meta: StoredMessageMeta }) => void
  /** TLS material for the implicit-TLS listener and STARTTLS upgrades */
  private tlsContext: SecureContext | null = null

  constructor(opts: ImapListenerOptions) {
    this.opts = opts
    this.timeoutMs = (opts.timeoutMin ?? DEFAULT_TIMEOUT_MIN) * 60_000
    this.maxConnections = opts.maxConnections ?? DEFAULT_MAX_CONNECTIONS
    this.maxMessageSize = opts.maxMessageSize ?? DEFAULT_MAX_MESSAGE_SIZE
    this.ingestHandler = (payload) => {
      void this.onMessageIngested(payload.meta)
    }
    this.opts.bus.on('message_ingested', this.ingestHandler)
  }

  /** Start the plaintext listener (and implicit TLS when configured). */
  async start(): Promise<{ host: string; port: number; tlsPort: number | null }> {
    if (this.server) return { host: this.opts.host, port: this.actualPort, tlsPort: this.actualTlsPort || null }
    const address = await this.listenNet(this.opts.port)
    this.actualPort = address
    let tlsPort: number | null = null
    if (this.opts.tlsCert && this.opts.tlsKey) {
      try {
        const cert = readFileSync(this.opts.tlsCert)
        const key = readFileSync(this.opts.tlsKey)
        // Context is needed for the implicit-TLS listener AND for STARTTLS on
        // the plaintext listener (even when IMAP_TLS_PORT=0).
        this.tlsContext = createSecureContext({ cert, key })
        if (this.opts.tlsPort) {
          const tls = createTlsServer({ cert, key }, (socket) => this.onConnection(socket as unknown as Socket, true))
          this.tlsServer = tls
          tls.on('error', (err: Error) => {
            this.opts.logger.warn({ err: err.message }, 'imap tls server error (contained)')
          })
          tlsPort = await new Promise<number>((resolve, reject) => {
            tls.once('error', reject)
            tls.listen(this.opts.tlsPort as number, this.opts.host, () => {
              const addr = tls.address()
              resolve(typeof addr === 'object' && addr ? addr.port : (this.opts.tlsPort as number))
            })
          })
          this.actualTlsPort = tlsPort
        }
      } catch (err) {
        this.opts.logger.error({ err: String(err) }, 'imap TLS setup failed (continuing without TLS / STARTTLS)')
        this.tlsServer = undefined
        this.tlsContext = null
        tlsPort = null
      }
    }
    return { host: this.opts.host, port: this.actualPort, tlsPort }
  }

  private listenNet(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => this.onConnection(socket))
      this.server = server
      server.once('error', reject)
      server.on('error', (err: Error) => {
        this.opts.logger.warn({ err: err.message }, 'imap server error (contained)')
      })
      server.listen(port, this.opts.host, () => {
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : port)
      })
    })
  }

  get port(): number {
    return this.actualPort
  }

  get tlsPort(): number | null {
    return this.actualTlsPort || null
  }

  /** Graceful stop: unregister from the bus, drop sessions, close listeners. */
  async stop(): Promise<void> {
    const busWithOff = this.opts.bus as EventBus & { off?: (event: 'message_ingested', handler: (p: { meta: StoredMessageMeta }) => void) => boolean }
    busWithOff.off?.('message_ingested', this.ingestHandler)
    for (const s of this.sessions) {
      s.closed = true
      try {
        s.idle?.resolve()
        s.socket.destroy()
      } catch {
        // ignore
      }
    }
    this.sessions.clear()
    const closers: Array<Promise<void>> = []
    for (const srv of [this.server, this.tlsServer]) {
      if (!srv) continue
      closers.push(
        new Promise<void>((resolve) => {
          srv.close(() => resolve())
        }),
      )
    }
    await Promise.all(closers)
    this.server = undefined
    this.tlsServer = undefined
  }

  // ---------------- connection plumbing ----------------

  private starttlsAvailable(): boolean {
    return this.opts.starttls !== false && this.tlsContext !== null
  }

  private capabilityLine(s: ImapSession): string {
    let caps =
      'IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LITERAL+ UNSELECT NAMESPACE ID SASL-IR AUTH=PLAIN ESEARCH CONDSTORE QRESYNC ENABLE SORT THREAD=REFERENCES THREAD=ORDEREDSUBJECT'
    if (!s.secure && this.starttlsAvailable()) caps += ' STARTTLS LOGINDISABLED'
    return caps
  }

  private onConnection(socket: Socket, implicitTls = false): void {
    socket.setNoDelay(true)
    if (this.sessions.size >= this.maxConnections) {
      socket.write('* BYE mailcollect IMAP server at connection limit\r\n')
      socket.destroy()
      return
    }
    const s: ImapSession = {
      socket,
      buf: Buffer.alloc(0),
      tokens: [],
      pendingLiteral: null,
      state: 'notAuthenticated',
      user: null,
      selected: null,
      idle: null,
      awaitLine: null,
      tail: Promise.resolve(),
      closed: false,
      refreshing: false,
      condstore: false,
      qresync: false,
      secure: implicitTls,
    }
    this.sessions.add(s)
    this.attachSocketHandlers(s, socket)

    this.writeLine(s, `* OK [CAPABILITY ${this.capabilityLine(s)}] mailcollect IMAP4rev1 server ready`)
  }

  /** Attach the per-session socket plumbing (also re-attached after a STARTTLS upgrade). */
  private attachSocketHandlers(s: ImapSession, socket: Socket): void {
    socket.setTimeout(this.timeoutMs)
    socket.on('timeout', () => {
      if (!s.closed) {
        this.writeLine(s, '* BYE autologout; idle for too long')
        this.closeSession(s)
      }
    })
    socket.on('data', (chunk: Buffer) => this.onData(s, chunk))
    socket.on('error', (err: Error) => {
      this.opts.logger.warn({ err: err.message, remote: socket.remoteAddress }, 'imap connection error (contained)')
    })
    socket.on('close', () => {
      s.closed = true
      this.sessions.delete(s)
      if (s.awaitLine) {
        const waiter = s.awaitLine
        s.awaitLine = null
        waiter.resolve('')
      }
      if (s.idle) {
        const idle = s.idle
        s.idle = null
        idle.resolve()
      }
    })
  }

  private onData(s: ImapSession, chunk: Buffer): void {
    if (s.closed) return
    s.buf = Buffer.concat([s.buf, chunk])
    for (;;) {
      if (s.closed) return
      if (s.awaitLine) {
        const nl = s.buf.indexOf(0x0a)
        if (nl === -1) {
          if (s.buf.length > MAX_LINE_BYTES) this.fatal(s, '* BYE line too long')
          return
        }
        let lineBuf = s.buf.subarray(0, nl)
        s.buf = s.buf.subarray(nl + 1)
        if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1)
        const waiter = s.awaitLine
        s.awaitLine = null
        waiter.resolve(lineBuf.toString('utf8'))
        continue
      }
      if (s.pendingLiteral !== null) {
        const need = s.pendingLiteral
        if (s.buf.length < need) return
        const data = Buffer.from(s.buf.subarray(0, need))
        s.buf = s.buf.subarray(need)
        s.pendingLiteral = null
        s.tokens.push({ type: 'literal', value: data })
        continue
      }
      const nl = s.buf.indexOf(0x0a)
      if (nl === -1) {
        if (s.buf.length > MAX_LINE_BYTES) this.fatal(s, '* BYE command line too long')
        return
      }
      let lineBuf = s.buf.subarray(0, nl)
      s.buf = s.buf.subarray(nl + 1)
      if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1)
      const line = lineBuf.toString('utf8')

      if (s.idle) {
        if (line.trim().toUpperCase() === 'DONE') {
          const idle = s.idle
          s.idle = null
          idle.resolve()
        } else if (line.trim().length > 0) {
          this.writeLine(s, '* BAD expected DONE while idling')
        }
        continue
      }

      const marker = literalMarker(line)
      if (marker) {
        try {
          s.tokens.push(...tokenizeFragment(marker.head))
        } catch {
          s.tokens = []
          this.fatal(s, '* BAD bad command syntax')
          return
        }
        if (marker.size > this.maxMessageSize) {
          const tag = s.tokens[0]?.type === 'atom' ? s.tokens[0].value : '*'
          s.tokens = []
          this.writeLine(s, `${tag} NO [TOOBIG] literal exceeds the ${this.maxMessageSize} byte limit`)
          this.closeSession(s)
          return
        }
        if (!marker.plus) this.writeLine(s, '+ ready for literal data')
        if (marker.size === 0) {
          s.tokens.push({ type: 'literal', value: Buffer.alloc(0) })
          continue
        }
        s.pendingLiteral = marker.size
        continue
      }

      try {
        s.tokens.push(...tokenizeFragment(line))
      } catch {
        s.tokens = []
        this.fatal(s, '* BAD bad command syntax')
        return
      }
      const tokens = s.tokens
      s.tokens = []
      if (tokens.length === 0) continue
      s.tail = s.tail
        .then(() => this.dispatch(s, tokens))
        .catch((err: unknown) => {
          this.opts.logger.error({ err: String(err) }, 'imap command crashed (contained)')
          if (!s.closed) this.writeLine(s, '* BAD internal server error')
        })
    }
  }

  private fatal(s: ImapSession, line: string): void {
    this.writeLine(s, line)
    this.closeSession(s)
  }

  private writeRaw(s: ImapSession, chunk: string | Buffer): void {
    if (s.closed) return
    s.socket.write(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }

  private writeLine(s: ImapSession, line: string): void {
    this.writeRaw(s, `${line}\r\n`)
  }

  private writeOut(s: ImapSession, out: mime.Out): void {
    for (const part of out) this.writeRaw(s, part)
  }

  private closeSession(s: ImapSession): void {
    if (s.closed) return
    s.closed = true
    s.socket.end()
  }

  private readLine(s: ImapSession): Promise<string> {
    return new Promise((resolve) => {
      s.awaitLine = { resolve }
    })
  }

  // ---------------- auth ----------------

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

  private async failLogin(s: ImapSession, tag: string, username: string): Promise<void> {
    const delay = this.authFailDelayMs(s.socket.remoteAddress ?? 'unknown')
    this.opts.logger.warn({ user: username, remote: s.socket.remoteAddress, throttledMs: delay }, 'imap auth failed')
    if (delay > 0) await sleepMs(delay)
    this.writeLine(s, `${tag} NO [AUTHENTICATIONFAILED] authentication failed`)
  }

  private async authenticate(s: ImapSession, tag: string, username: string, password: string): Promise<void> {
    const name = username.trim()
    const anonPw = this.opts.anonymousPassword
    if (anonPw && name.toLowerCase() === 'anonymous' && constantTimeEqual(password, anonPw)) {
      try {
        await this.opts.storage.folders.ensureSystemFolders(ANONYMOUS_USER_ID)
      } catch (err) {
        this.opts.logger.error({ err: String(err) }, 'imap anonymous folder bootstrap failed')
      }
      s.user = { id: ANONYMOUS_USER_ID, email: ANONYMOUS_EMAIL }
      s.state = 'authenticated'
      this.opts.logger.info({ user: ANONYMOUS_EMAIL }, 'imap login ok (anonymous)')
      this.writeLine(s, `${tag} OK [CAPABILITY ${this.capabilityLine(s)}] logged in`)
      return
    }
    try {
      const user = await this.opts.storage.users.getUserByEmail(name)
      if (!user || !user.enabled) return await this.failLogin(s, tag, name)
      const ok = await verifyArgon2(user.passwordHash, password).catch(() => false)
      if (!ok) return await this.failLogin(s, tag, name)
      try {
        await this.opts.storage.folders.ensureSystemFolders(user.id)
      } catch (err) {
        this.opts.logger.warn({ err: String(err), user: user.email }, 'imap ensureSystemFolders failed (continuing)')
      }
      s.user = { id: user.id, email: user.email }
      s.state = 'authenticated'
      this.opts.logger.info({ user: user.email }, 'imap login ok')
      this.writeLine(s, `${tag} OK [CAPABILITY ${this.capabilityLine(s)}] logged in`)
    } catch (err) {
      this.opts.logger.error({ err: String(err) }, 'imap login handler failure')
      this.writeLine(s, `${tag} NO [UNAVAILABLE] authentication temporarily unavailable`)
    }
  }

  // ---------------- command dispatch ----------------

  private async dispatch(s: ImapSession, tokens: Token[]): Promise<void> {
    if (s.closed) return
    const tagTok = tokens[0]
    if (!tagTok || tagTok.type !== 'atom') {
      this.writeLine(s, '* BAD missing command tag')
      return
    }
    const tag = tagTok.value
    const cmdTok = tokens[1]
    if (!cmdTok || cmdTok.type !== 'atom') {
      this.writeLine(s, `${tag} BAD missing command`)
      return
    }
    const cmd = cmdTok.value.toUpperCase()
    const cur = new TokenCursor(tokens, 2)
    try {
      switch (cmd) {
        case 'CAPABILITY':
          return this.cmdCapability(s, tag)
        case 'NOOP':
          return await this.cmdNoop(s, tag)
        case 'CHECK':
          return this.writeLine(s, `${tag} OK CHECK completed`)
        case 'LOGOUT':
          return this.cmdLogout(s, tag)
        case 'ID':
          return this.cmdId(s, tag)
        case 'NAMESPACE':
          if (!this.requireAuth(s, tag)) return
          this.writeLine(s, '* NAMESPACE (("" "/")) NIL NIL')
          return this.writeLine(s, `${tag} OK NAMESPACE completed`)
        case 'STARTTLS':
          return await this.cmdStarttls(s, tag)
        case 'ENABLE':
          return await this.cmdEnable(s, tag, cur)
        case 'LOGIN':
          return await this.cmdLogin(s, tag, cur)
        case 'AUTHENTICATE':
          return await this.cmdAuthenticate(s, tag, cur)
        case 'SELECT':
          return await this.cmdSelect(s, tag, cur, false)
        case 'EXAMINE':
          return await this.cmdSelect(s, tag, cur, true)
        case 'CREATE':
          return await this.cmdCreate(s, tag, cur)
        case 'DELETE':
          return await this.cmdDelete(s, tag, cur)
        case 'RENAME':
          return await this.cmdRename(s, tag, cur)
        case 'SUBSCRIBE':
          return await this.cmdSubscribe(s, tag, cur, true)
        case 'UNSUBSCRIBE':
          return await this.cmdSubscribe(s, tag, cur, false)
        case 'LIST':
          return await this.cmdList(s, tag, cur, false)
        case 'LSUB':
          return await this.cmdList(s, tag, cur, true)
        case 'STATUS':
          return await this.cmdStatus(s, tag, cur)
        case 'APPEND':
          return await this.cmdAppend(s, tag, cur)
        case 'FETCH':
          return await this.cmdFetch(s, tag, cur, false)
        case 'STORE':
          return await this.cmdStore(s, tag, cur, false)
        case 'SEARCH':
          return await this.cmdSearch(s, tag, cur, false)
        case 'SORT':
          return await this.cmdSort(s, tag, cur, false)
        case 'THREAD':
          return await this.cmdThread(s, tag, cur, false)
        case 'COPY':
          return await this.cmdCopyMove(s, tag, cur, false, false)
        case 'MOVE':
          return await this.cmdCopyMove(s, tag, cur, false, true)
        case 'EXPUNGE':
          return await this.cmdExpunge(s, tag, null)
        case 'CLOSE':
          return await this.cmdClose(s, tag)
        case 'UNSELECT':
          return this.cmdUnselect(s, tag)
        case 'IDLE':
          return await this.cmdIdle(s, tag)
        case 'UID': {
          const sub = cur.atom()
          if (!sub) return this.writeLine(s, `${tag} BAD UID requires a subcommand`)
          switch (sub.toUpperCase()) {
            case 'FETCH':
              return await this.cmdFetch(s, tag, cur, true)
            case 'STORE':
              return await this.cmdStore(s, tag, cur, true)
            case 'SEARCH':
              return await this.cmdSearch(s, tag, cur, true)
            case 'SORT':
              return await this.cmdSort(s, tag, cur, true)
            case 'THREAD':
              return await this.cmdThread(s, tag, cur, true)
            case 'COPY':
              return await this.cmdCopyMove(s, tag, cur, true, false)
            case 'MOVE':
              return await this.cmdCopyMove(s, tag, cur, true, true)
            case 'EXPUNGE': {
              const setStr = cur.string()
              if (setStr === null) return this.writeLine(s, `${tag} BAD UID EXPUNGE requires a UID set`)
              return await this.cmdExpunge(s, tag, { type: 'uid-set', text: setStr })
            }
            default:
              return this.writeLine(s, `${tag} BAD unknown UID subcommand '${sub}'`)
          }
        }
        default:
          return this.writeLine(s, `${tag} BAD unknown command '${cmd}'`)
      }
    } catch (err) {
      if (err instanceof BadCommand) {
        this.writeLine(s, `${tag} BAD ${err.message}`)
        return
      }
      this.opts.logger.error({ err: String(err), command: cmd }, 'imap command handler failed (contained)')
      if (!s.closed) this.writeLine(s, `${tag} BAD internal server error`)
    }
  }

  private requireAuth(s: ImapSession, tag: string): boolean {
    if (s.user) return true
    this.writeLine(s, `${tag} NO not authenticated`)
    return false
  }

  private requireSelected(s: ImapSession, tag: string): SelectedMailbox | null {
    if (!s.user) {
      this.writeLine(s, `${tag} NO not authenticated`)
      return null
    }
    if (!s.selected) {
      this.writeLine(s, `${tag} BAD no mailbox selected`)
      return null
    }
    return s.selected
  }

  // ---------------- CONDSTORE / QRESYNC helpers ----------------

  /** Mark the connection CONDSTORE-aware; true when this was the first enabling command. */
  private enableCondstore(s: ImapSession): boolean {
    if (s.condstore) return false
    s.condstore = true
    return true
  }

  /**
   * RFC 7162 §3.1: the first CONDSTORE enabling command executed while a
   * mailbox is selected must report that mailbox's HIGHESTMODSEQ.
   */
  private announceHighest(s: ImapSession, newlyEnabled: boolean): void {
    if (newlyEnabled && s.selected && !s.closed) {
      this.writeLine(s, `* OK [HIGHESTMODSEQ ${s.selected.highestmodseq}] highest mod-sequence`)
    }
  }

  private bumpSelHighest(s: ImapSession, modseq: number): void {
    if (s.selected && modseq > s.selected.highestmodseq) s.selected.highestmodseq = modseq
  }

  /** ENABLE (RFC 5161) — only accepted before a mailbox is selected. */
  private async cmdEnable(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    if (s.state === 'selected') {
      return this.writeLine(s, `${tag} BAD ENABLE is only valid in authenticated state`)
    }
    const enabled: string[] = []
    while (!cur.atEnd()) {
      const a = cur.atom()
      if (a === null) return this.writeLine(s, `${tag} BAD ENABLE requires capability names`)
      const up = a.toUpperCase()
      if (up === 'QRESYNC') {
        this.enableCondstore(s)
        s.qresync = true
        if (!enabled.includes('QRESYNC')) enabled.push('QRESYNC')
      } else if (up === 'CONDSTORE') {
        this.enableCondstore(s)
        if (!enabled.includes('CONDSTORE')) enabled.push('CONDSTORE')
      }
      // Unknown capabilities are ignored per RFC 5161.
    }
    this.writeLine(s, enabled.length > 0 ? `* ENABLED ${enabled.join(' ')}` : '* ENABLED')
    this.writeLine(s, `${tag} OK ENABLE completed`)
  }

  // ---------------- simple commands ----------------

  private cmdCapability(s: ImapSession, tag: string): void {
    this.writeLine(s, `* CAPABILITY ${this.capabilityLine(s)}`)
    this.writeLine(s, `${tag} OK CAPABILITY completed`)
  }

  // ---------------- STARTTLS ----------------

  /** Auth requires TLS when STARTTLS is offered on this listener (RFC 3207 + LOGINDISABLED). */
  private tlsRequired(s: ImapSession): boolean {
    return !s.secure && this.starttlsAvailable()
  }

  private async cmdStarttls(s: ImapSession, tag: string): Promise<void> {
    if (s.state !== 'notAuthenticated' || s.user) {
      return this.writeLine(s, `${tag} BAD STARTTLS is only valid before authentication`)
    }
    if (s.secure) return this.writeLine(s, `${tag} BAD already using TLS`)
    if (!this.starttlsAvailable() || !this.tlsContext) {
      return this.writeLine(s, `${tag} NO [CANNOT] STARTTLS is not available (no TLS certificate configured)`)
    }
    const plain = s.socket
    // Stop parsing plaintext commands: the TLS ClientHello arrives as soon as the
    // client sees the OK response (bytes that beat the callback stay buffered
    // because the socket pauses when it has no data listener).
    plain.removeAllListeners('data')
    plain.write(`${tag} OK Begin TLS negotiation now\r\n`, () => {
      try {
        this.upgradeToTls(s)
      } catch (err) {
        this.opts.logger.error({ err: String(err) }, 'imap STARTTLS upgrade failed')
        this.closeSession(s)
      }
    })
  }

  /** Wrap the accepted plaintext socket in a server-side TLS socket (RFC 3207). */
  private upgradeToTls(s: ImapSession): void {
    if (s.closed || !this.tlsContext) return
    const plain = s.socket
    plain.removeAllListeners()
    const secured = new TLSSocket(plain, { isServer: true, secureContext: this.tlsContext })
    s.socket = secured as unknown as Socket
    s.secure = true
    s.buf = Buffer.alloc(0)
    s.tokens = []
    s.pendingLiteral = null
    this.attachSocketHandlers(s, secured as unknown as Socket)
  }

  private cmdLogout(s: ImapSession, tag: string): void {
    this.writeLine(s, '* BYE mailcollect IMAP server logging out')
    this.writeLine(s, `${tag} OK LOGOUT completed`)
    this.closeSession(s)
  }

  private cmdId(s: ImapSession, tag: string): void {
    this.writeLine(s, '* ID ("name" "mailcollect" "version" "1.2.0")')
    this.writeLine(s, `${tag} OK ID completed`)
  }

  private async cmdNoop(s: ImapSession, tag: string): Promise<void> {
    if (s.selected && !s.closed) {
      await this.refreshSelected(s)
    }
    this.writeLine(s, `${tag} OK NOOP completed`)
  }

  private async cmdLogin(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (s.state !== 'notAuthenticated') return this.writeLine(s, `${tag} BAD already authenticated`)
    if (this.tlsRequired(s)) {
      return this.writeLine(s, `${tag} NO [PRIVACYREQUIRED] TLS is required before authentication (issue STARTTLS)`)
    }
    const username = cur.string()
    const password = cur.string()
    if (username === null || password === null) return this.writeLine(s, `${tag} BAD LOGIN requires a user name and password`)
    await this.authenticate(s, tag, username, password)
  }

  private async cmdAuthenticate(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (s.state !== 'notAuthenticated') return this.writeLine(s, `${tag} BAD already authenticated`)
    if (this.tlsRequired(s)) {
      return this.writeLine(s, `${tag} NO [PRIVACYREQUIRED] TLS is required before authentication (issue STARTTLS)`)
    }
    const mech = cur.atom()
    if (!mech || mech.toUpperCase() !== 'PLAIN') {
      return this.writeLine(s, `${tag} NO [CANNOT] unsupported authentication mechanism`)
    }
    let b64 = cur.string()
    if (b64 === null) {
      this.writeLine(s, '+ ')
      const line = await this.readLine(s)
      if (s.closed) return
      b64 = line.trim()
    }
    if (b64 === '*') return this.writeLine(s, `${tag} BAD authentication cancelled`)
    if (b64 === '=') b64 = ''
    let decoded: string
    try {
      decoded = Buffer.from(b64, 'base64').toString('utf8')
    } catch {
      return this.writeLine(s, `${tag} BAD invalid base64`)
    }
    const parts = decoded.split('\u0000')
    if (parts.length < 3) return this.writeLine(s, `${tag} BAD malformed SASL PLAIN response`)
    const authcid = parts[1] ?? ''
    const passwd = parts[2] ?? ''
    await this.authenticate(s, tag, authcid, passwd)
  }

  // ---------------- mailbox selection / listing ----------------

  private async cmdSelect(s: ImapSession, tag: string, cur: TokenCursor, readOnly: boolean): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD mailbox name required`)

    // Optional SELECT/EXAMINE parameters: (CONDSTORE) and/or (QRESYNC (...)).
    let wantCondstore = false
    let qresyncReq: QresyncRequest | null = null
    if (!cur.atEnd()) {
      const pt = cur.peek()
      if (!pt || pt.type !== 'lparen') return this.writeLine(s, `${tag} BAD unexpected SELECT argument`)
      const params = cur.list() ?? []
      const pc = new TokenCursor(params)
      while (!pc.atEnd()) {
        const a = pc.atom()
        if (!a) return this.writeLine(s, `${tag} BAD invalid SELECT parameter`)
        const key = a.toUpperCase()
        if (key === 'CONDSTORE') {
          wantCondstore = true
          continue
        }
        if (key === 'QRESYNC') {
          if (!s.qresync) return this.writeLine(s, `${tag} BAD QRESYNC not enabled (send ENABLE QRESYNC first)`)
          const inner = pc.list()
          if (!inner) return this.writeLine(s, `${tag} BAD QRESYNC requires a parameter list`)
          const qc = new TokenCursor(inner)
          const uvTok = qc.string()
          const msTok = qc.string()
          const uv = Number(uvTok)
          const ms = Number(msTok)
          if (uvTok === null || msTok === null || !/^\d+$/.test(uvTok) || !/^\d+$/.test(msTok) || !Number.isSafeInteger(uv) || !Number.isSafeInteger(ms)) {
            return this.writeLine(s, `${tag} BAD malformed QRESYNC parameters`)
          }
          let knownUids: string | null = null
          if (!qc.atEnd()) {
            const k = qc.string()
            if (k === null || parseSetRanges(k, 1) === null) {
              return this.writeLine(s, `${tag} BAD malformed QRESYNC known-uids`)
            }
            knownUids = k
          }
          let seqMatch: { seqs: string; uids: string } | null = null
          if (!qc.atEnd()) {
            const sm = qc.list()
            if (!sm) return this.writeLine(s, `${tag} BAD malformed QRESYNC sequence match data`)
            const smc = new TokenCursor(sm)
            const seqs = smc.string()
            const uids = smc.string()
            if (
              seqs === null ||
              uids === null ||
              !smc.atEnd() ||
              parseSetRanges(seqs, 1) === null ||
              parseSetRanges(uids, 1) === null
            ) {
              return this.writeLine(s, `${tag} BAD malformed QRESYNC sequence match data`)
            }
            seqMatch = { seqs, uids }
          }
          if (!qc.atEnd()) return this.writeLine(s, `${tag} BAD malformed QRESYNC parameters`)
          qresyncReq = { uidvalidity: uv, modseq: ms, knownUids, seqMatch }
          continue
        }
        return this.writeLine(s, `${tag} BAD unsupported SELECT parameter '${a}'`)
      }
    }

    const name = decodeUtf7(rawName)
    const folder = await mb.resolveFolder(this.opts.storage, s.user!.id, name)
    if (!folder) return this.writeLine(s, `${tag} NO [NONEXISTENT] no such mailbox`)
    const hadSelected = s.selected !== null
    if (wantCondstore || qresyncReq) {
      // SELECT/EXAMINE parameters are CONDSTORE enabling commands.
      this.enableCondstore(s)
    }
    const view = await mb.syncMailbox(this.opts.storage, s.user!.id, folder)
    s.state = 'selected'
    s.selected = {
      folder,
      uidvalidity: view.uidvalidity,
      uidnext: view.uidnext,
      highestmodseq: view.highestmodseq,
      readOnly,
      entries: view.entries,
    }
    if (hadSelected) this.writeLine(s, '* OK [CLOSED] Previous mailbox closed')
    const entries = view.entries
    this.writeLine(s, `* ${entries.length} EXISTS`)
    this.writeLine(s, '* 0 RECENT')
    this.writeLine(s, '* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)')
    if (readOnly) {
      this.writeLine(s, '* OK [PERMANENTFLAGS ()] read-only mailbox')
    } else {
      this.writeLine(s, '* OK [PERMANENTFLAGS (\\Seen \\Flagged \\Deleted)] flags permitted')
    }
    this.writeLine(s, `* OK [UIDVALIDITY ${view.uidvalidity}] UIDs valid`)
    this.writeLine(s, `* OK [UIDNEXT ${view.uidnext}] predicted next UID`)
    this.writeLine(s, `* OK [HIGHESTMODSEQ ${view.highestmodseq}] highest mod-sequence`)
    const firstUnseen = entries.find((e) => !e.read)
    if (firstUnseen) this.writeLine(s, `* OK [UNSEEN ${firstUnseen.seq}] first unseen`)
    let uidvalidityMismatch = false
    if (qresyncReq) {
      if (qresyncReq.uidvalidity !== view.uidvalidity) {
        uidvalidityMismatch = true
      } else {
        await this.writeQresyncChanges(s, s.selected, entries, qresyncReq)
      }
    }
    this.writeLine(
      s,
      `${tag} OK [${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${readOnly ? 'EXAMINE' : 'SELECT'} completed${uidvalidityMismatch ? ' (UIDVALIDITY mismatch)' : ''}`,
    )
  }

  /**
   * Emit the QRESYNC SELECT/EXAMINE catch-up: VANISHED (EARLIER) for UIDs
   * expunged since the client's mod-sequence, then FETCH + FLAGS + MODSEQ for
   * messages whose flags changed (filtered by known-uids / seq-match data).
   */
  private async writeQresyncChanges(
    s: ImapSession,
    sel: SelectedMailbox,
    entries: mb.ImapEntry[],
    req: QresyncRequest,
  ): Promise<void> {
    const maxUid = Math.max(0, sel.uidnext - 1)
    let knownRanges: SeqRange[] | null = null
    if (req.knownUids !== null) knownRanges = parseSetRanges(req.knownUids, maxUid)
    let floor = 0
    if (req.seqMatch) {
      const seqRanges = parseSetRanges(req.seqMatch.seqs, entries.length)
      const uidRanges = parseSetRanges(req.seqMatch.uids, maxUid)
      if (seqRanges && uidRanges) floor = seqMatchFloor(seqRanges, uidRanges, entries)
    }
    const expunged = await mb.getExpungedSince(this.opts.storage, s.user!.id, sel.folder.id, req.modseq)
    const vanished = expunged
      .filter((e) => e.uid <= maxUid && e.uid > floor && (knownRanges === null || rangesContain(knownRanges, e.uid)))
      .map((e) => e.uid)
    if (vanished.length > 0) this.writeLine(s, `* VANISHED (EARLIER) ${compactSet(vanished)}`)
    for (const e of entries) {
      if (e.modseq <= req.modseq) continue
      if (knownRanges !== null && !rangesContain(knownRanges, e.uid)) continue
      this.writeLine(s, `* ${e.seq} FETCH (UID ${e.uid} FLAGS (${mb.flagsOf(e).join(' ')}) MODSEQ (${e.modseq}))`)
    }
  }

  private cmdUnselect(s: ImapSession, tag: string): void {
    if (!this.requireSelected(s, tag)) return
    s.selected = null
    s.state = 'authenticated'
    this.writeLine(s, `${tag} OK UNSELECT completed`)
  }

  private async cmdClose(s: ImapSession, tag: string): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    if (!sel.readOnly) {
      const deleted = sel.entries.filter((e) => e.deleted)
      if (deleted.length > 0) await mb.expungeEntries(this.opts.storage, s.user!.id, sel.folder, deleted)
    }
    s.selected = null
    s.state = 'authenticated'
    this.writeLine(s, `${tag} OK CLOSE completed`)
  }

  private async cmdList(s: ImapSession, tag: string, cur: TokenCursor, subscribedOnly: boolean): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const ref = cur.string()
    const pattern = cur.string()
    if (ref === null || pattern === null) return this.writeLine(s, `${tag} BAD LIST requires a reference and pattern`)
    const resp = subscribedOnly ? 'LSUB' : 'LIST'
    if (ref === '' && pattern === '') {
      this.writeLine(s, `* ${resp} (\\Noselect) "/" ""`)
      return this.writeLine(s, `${tag} OK ${resp} completed`)
    }
    const folders = await mb.listMailboxes(this.opts.storage, s.user!.id)
    const names = folders.map((f) => f.name)
    const regex = wildcardRegex(ref + pattern)
    for (const f of folders) {
      if (subscribedOnly && !f.subscribed) continue
      const wire = wireMailboxName(f)
      if (!regex.test(wire)) continue
      const hasChildren = names.some((n) => n.length > f.name.length && n.startsWith(`${f.name}/`))
      const attrs: string[] = [hasChildren ? '\\HasChildren' : '\\HasNoChildren']
      if (f.system && f.name.toLowerCase() === 'archive') attrs.push('\\Archive')
      if (f.system && f.name.toLowerCase() === 'starred') attrs.push('\\Flagged')
      this.writeLine(s, `* ${resp} (${attrs.join(' ')}) "/" ${mime.imapQuote(wire)}`)
    }
    this.writeLine(s, `${tag} OK ${resp} completed`)
  }

  private async cmdStatus(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD STATUS requires a mailbox`)
    const itemToks = cur.list() ?? []
    const items = itemToks
      .filter((t): t is { type: 'atom'; value: string } => t.type === 'atom')
      .map((t) => t.value.toUpperCase())
    if (items.length === 0) return this.writeLine(s, `${tag} BAD STATUS requires a list of items`)
    const name = decodeUtf7(rawName)
    const folder = await mb.resolveFolder(this.opts.storage, s.user!.id, name)
    if (!folder) return this.writeLine(s, `${tag} NO [NONEXISTENT] no such mailbox`)
    const view = await mb.syncMailbox(this.opts.storage, s.user!.id, folder)
    const pairs: string[] = []
    let highestRequested = false
    for (const item of items) {
      switch (item) {
        case 'MESSAGES':
          pairs.push('MESSAGES', String(view.entries.length))
          break
        case 'RECENT':
          pairs.push('RECENT', '0')
          break
        case 'UIDNEXT':
          pairs.push('UIDNEXT', String(view.uidnext))
          break
        case 'UIDVALIDITY':
          pairs.push('UIDVALIDITY', String(view.uidvalidity))
          break
        case 'UNSEEN':
          pairs.push('UNSEEN', String(view.entries.filter((e) => !e.read).length))
          break
        case 'DELETED':
          pairs.push('DELETED', String(view.entries.filter((e) => e.deleted).length))
          break
        case 'HIGHESTMODSEQ':
          pairs.push('HIGHESTMODSEQ', String(view.highestmodseq))
          highestRequested = true
          break
        default:
          return this.writeLine(s, `${tag} BAD unsupported STATUS item '${item}'`)
      }
    }
    if (s.selected && s.selected.folder.id === folder.id) {
      s.selected.highestmodseq = Math.max(s.selected.highestmodseq, view.highestmodseq)
    }
    if (highestRequested) {
      // STATUS (HIGHESTMODSEQ) is a CONDSTORE enabling command (RFC 7162 §3.1).
      this.announceHighest(s, this.enableCondstore(s))
    }
    this.writeLine(s, `* STATUS ${mime.imapQuote(wireMailboxName(folder))} (${pairs.join(' ')})`)
    this.writeLine(s, `${tag} OK STATUS completed`)
  }

  private async cmdCreate(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD CREATE requires a mailbox name`)
    const res = await mb.createMailbox(this.opts.storage, s.user!.id, decodeUtf7(rawName))
    if (!res.ok) {
      const code = res.code === 'CANNOT' ? 'CANNOT' : res.code === 'ALREADYEXISTS' ? 'ALREADYEXISTS' : 'NONEXISTENT'
      return this.writeLine(s, `${tag} NO [${code}] CREATE failed`)
    }
    this.writeLine(s, `${tag} OK CREATE completed`)
  }

  private async cmdDelete(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD DELETE requires a mailbox name`)
    const res = await mb.deleteMailbox(this.opts.storage, s.user!.id, decodeUtf7(rawName))
    if (!res.ok) {
      return this.writeLine(s, `${tag} NO [${res.code}] DELETE failed`)
    }
    if (s.selected && s.selected.folder.id === res.folder.id) {
      s.selected = null
      s.state = 'authenticated'
    }
    this.writeLine(s, `${tag} OK DELETE completed`)
  }

  private async cmdRename(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawFrom = cur.string()
    const rawTo = cur.string()
    if (rawFrom === null || rawTo === null) return this.writeLine(s, `${tag} BAD RENAME requires two mailbox names`)
    const res = await mb.renameMailbox(this.opts.storage, s.user!.id, decodeUtf7(rawFrom), decodeUtf7(rawTo))
    if (!res.ok) return this.writeLine(s, `${tag} NO [${res.code}] RENAME failed`)
    if (s.selected && s.selected.folder.id === res.folder.id) {
      s.selected.folder = { ...s.selected.folder, name: res.folder.name }
    }
    this.writeLine(s, `${tag} OK RENAME completed`)
  }

  private async cmdSubscribe(s: ImapSession, tag: string, cur: TokenCursor, on: boolean): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD SUBSCRIBE requires a mailbox name`)
    const folder = await mb.resolveFolder(this.opts.storage, s.user!.id, decodeUtf7(rawName))
    if (!folder) return this.writeLine(s, `${tag} NO [NONEXISTENT] no such mailbox`)
    await mb.setSubscribed(this.opts.storage, s.user!.id, folder, on)
    this.writeLine(s, `${tag} OK ${on ? 'SUBSCRIBE' : 'UNSUBSCRIBE'} completed`)
  }

  // ---------------- APPEND ----------------

  private async cmdAppend(s: ImapSession, tag: string, cur: TokenCursor): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    const rawName = cur.string()
    if (rawName === null) return this.writeLine(s, `${tag} BAD APPEND requires a mailbox name`)
    let flagTokens: Token[] | null = null
    const next0 = cur.peek()
    if (next0 && next0.type === 'lparen') flagTokens = cur.list()
    let literal: Token | null = null
    let dateRaw: string | null = null
    const next1 = cur.next()
    if (next1) {
      if (next1.type === 'literal') literal = next1
      else {
        // optional date-time string before the literal
        if (next1.type === 'string' || next1.type === 'atom') dateRaw = next1.value
        const next2 = cur.next()
        if (next2 && next2.type === 'literal') literal = next2
      }
    }
    if (!literal || literal.type !== 'literal') {
      return this.writeLine(s, `${tag} BAD APPEND requires message literal`)
    }
    let receivedAt: string | undefined
    if (dateRaw !== null) {
      const parsedDate = parseAppendDateTime(dateRaw)
      if (parsedDate === null) return this.writeLine(s, `${tag} BAD invalid APPEND date-time`)
      receivedAt = parsedDate
    }
    const folder = await mb.resolveFolder(this.opts.storage, s.user!.id, decodeUtf7(rawName))
    if (!folder) return this.writeLine(s, `${tag} NO [TRYCREATE] no such mailbox`)
    const flags = new Set<string>()
    for (const t of flagTokens ?? []) {
      if (t.type === 'atom') flags.add(t.value.toUpperCase())
    }
    try {
      const res = await mb.appendMessage(
        this.opts.storage,
        this.opts.bus,
        this.opts.logger,
        { id: s.user!.id, email: s.user!.email },
        folder,
        literal.value,
        { seen: flags.has('\\SEEN'), flagged: flags.has('\\FLAGGED') },
        receivedAt ? { receivedAt } : undefined,
      )
      this.opts.logger.info({ user: s.user!.email, mailbox: folder.name, bytes: literal.value.length }, 'imap append ok')
      if (s.selected && s.selected.folder.id === folder.id) {
        await this.refreshSelected(s)
      }
      this.writeLine(s, `${tag} OK [APPENDUID ${res.uidvalidity} ${res.uid}] APPEND completed`)
    } catch (err) {
      this.opts.logger.error({ err: String(err), user: s.user!.email }, 'imap append failed')
      this.writeLine(s, `${tag} NO [CANNOT] APPEND failed`)
    }
  }

  // ---------------- sequence sets / FETCH ----------------

  private resolveSet(
    text: string,
    entries: mb.ImapEntry[],
    byUid: boolean,
  ): Set<number> | null {
    const max = byUid ? (entries.length > 0 ? entries[entries.length - 1]!.uid : 0) : entries.length
    const ranges = parseSetRanges(text, max)
    if (!ranges) return null
    const result = new Set<number>() // seq numbers
    for (const e of entries) {
      const key = byUid ? e.uid : e.seq
      if (rangesContain(ranges, key)) result.add(e.seq)
    }
    return result
  }

  private expandFetchMacros(items: string[]): string[] {
    const out: string[] = []
    for (const raw of items) {
      const it = raw.toUpperCase()
      if (it === 'ALL') out.push('FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE')
      else if (it === 'FAST') out.push('FLAGS', 'INTERNALDATE', 'RFC822.SIZE')
      else if (it === 'FULL') out.push('FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE', 'BODY')
      else out.push(raw)
    }
    return out
  }

  private parseBodyItem(spec: string): {
    peek: boolean
    section: string
    partial: { origin: number; count: number } | null
    label: string
  } | null {
    const upper = spec.toUpperCase()
    if (!upper.startsWith('BODY[') && !upper.startsWith('BODY.PEEK[')) return null
    const peek = upper.startsWith('BODY.PEEK[')
    const open = spec.indexOf('[')
    const close = spec.indexOf(']', open + 1)
    if (open === -1 || close === -1) return null
    const section = spec.slice(open + 1, close)
    let partial: { origin: number; count: number } | null = null
    const rest = spec.slice(close + 1)
    if (rest.startsWith('<') && rest.endsWith('>')) {
      const m = /^<(\d+)\.(\d+)>$/.exec(rest)
      if (!m) return null
      partial = { origin: Number(m[1]), count: Number(m[2]) }
    } else if (rest !== '') {
      return null
    }
    const label = `BODY[${mime.sectionLabel(section)}]${partial ? `<${partial.origin}>` : ''}`
    return { peek, section, partial, label }
  }

  private async cmdFetch(s: ImapSession, tag: string, cur: TokenCursor, byUid: boolean): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    const setStr = cur.string()
    if (setStr === null) return this.writeLine(s, `${tag} BAD FETCH requires a sequence set`)
    let rawItems: string[]
    const t = cur.peek()
    if (t && t.type === 'lparen') {
      const toks = cur.list() ?? []
      rawItems = toks.filter((x): x is { type: 'atom'; value: string } => x.type === 'atom').map((x) => x.value)
    } else {
      rawItems = []
      while (!cur.atEnd()) {
        const p = cur.peek()
        if (p && p.type === 'lparen') break
        const a = cur.atom()
        if (a === null) return this.writeLine(s, `${tag} BAD FETCH attributes must be atoms`)
        rawItems.push(a)
      }
    }
    if (rawItems.length === 0) return this.writeLine(s, `${tag} BAD FETCH requires data items`)

    // Optional FETCH modifiers (RFC 4466): (CHANGEDSINCE <modseq> [VANISHED])
    let changedSince: number | null = null
    let wantVanished = false
    const mt = cur.peek()
    if (mt) {
      if (mt.type !== 'lparen') return this.writeLine(s, `${tag} BAD unexpected FETCH argument`)
      const mods = cur.list() ?? []
      const mc = new TokenCursor(mods)
      while (!mc.atEnd()) {
        const a = mc.atom()
        if (!a) return this.writeLine(s, `${tag} BAD invalid FETCH modifier`)
        const key = a.toUpperCase()
        if (key === 'CHANGEDSINCE') {
          const v = mc.string()
          if (v === null || !/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) {
            return this.writeLine(s, `${tag} BAD CHANGEDSINCE requires a mod-sequence`)
          }
          changedSince = Number(v)
        } else if (key === 'VANISHED') {
          wantVanished = true
        } else {
          return this.writeLine(s, `${tag} BAD unsupported FETCH modifier '${a}'`)
        }
      }
      if (!mc.atEnd()) return this.writeLine(s, `${tag} BAD invalid FETCH modifier`)
    }
    if (wantVanished) {
      if (!byUid) return this.writeLine(s, `${tag} BAD VANISHED is only valid with UID FETCH`)
      if (!s.qresync) return this.writeLine(s, `${tag} BAD VANISHED requires ENABLE QRESYNC`)
      if (changedSince === null) return this.writeLine(s, `${tag} BAD VANISHED requires CHANGEDSINCE`)
    }

    const items = this.expandFetchMacros(rawItems)
    // Validate item specs before emitting anything.
    for (const it of items) {
      const up = it.toUpperCase()
      if (
        ['UID', 'FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE', 'BODY', 'BODYSTRUCTURE', 'RFC822', 'RFC822.HEADER', 'RFC822.TEXT', 'MODSEQ'].includes(up)
      ) {
        continue
      }
      if (this.parseBodyItem(it)) continue
      return this.writeLine(s, `${tag} BAD unsupported FETCH item '${it}'`)
    }

    // MODSEQ item / CHANGEDSINCE are CONDSTORE enabling commands.
    if (changedSince !== null || items.some((it) => it.toUpperCase() === 'MODSEQ')) {
      this.announceHighest(s, this.enableCondstore(s))
    }

    const matchedSeq = this.resolveSet(setStr, sel.entries, byUid)
    if (!matchedSeq) return this.writeLine(s, `${tag} BAD invalid sequence set`)
    let entries = sel.entries.filter((e) => matchedSeq.has(e.seq))
    if (changedSince !== null) entries = entries.filter((e) => e.modseq > changedSince)

    // VANISHED (EARLIER) must precede any FETCH responses (RFC 7162 §3.2.6).
    if (wantVanished && changedSince !== null) {
      const expunged = await mb.getExpungedSince(this.opts.storage, s.user!.id, sel.folder.id, changedSince)
      const maxUid = Math.max(0, sel.uidnext - 1, ...expunged.map((e) => e.uid))
      const setRanges = parseSetRanges(setStr, maxUid)
      if (setRanges) {
        const gone = expunged.filter((e) => rangesContain(setRanges, e.uid)).map((e) => e.uid)
        if (gone.length > 0) this.writeLine(s, `* VANISHED (EARLIER) ${compactSet(gone)}`)
      }
    }

    // Once CONDSTORE is enabled, all untagged FETCH responses carry UID + MODSEQ
    // (RFC 7162 §3.2.4); CHANGEDSINCE implicitly adds MODSEQ.
    const effectiveItems = [...items]
    const hasItem = (name: string): boolean => effectiveItems.some((it) => it.toUpperCase() === name)
    if (changedSince !== null && !hasItem('MODSEQ')) effectiveItems.push('MODSEQ')
    if (s.condstore) {
      if (!hasItem('UID')) effectiveItems.unshift('UID')
      if (!hasItem('MODSEQ')) effectiveItems.push('MODSEQ')
    }

    const rawCache = new Map<string, Buffer | null>()
    const rootCache = new Map<string, mime.MimePart>()
    const detailCache = new Map<string, mb.ImapDetail | null>()
    const getDetail = async (id: string): Promise<mb.ImapDetail | null> => {
      if (!detailCache.has(id)) detailCache.set(id, await mb.loadDetail(this.opts.storage, id))
      return detailCache.get(id) ?? null
    }
    const getRaw = async (entry: mb.ImapEntry): Promise<Buffer | null> => {
      if (rawCache.has(entry.id)) return rawCache.get(entry.id) ?? null
      let raw: Buffer | null = null
      try {
        const meta = await this.opts.storage.messages.getDetail(entry.id)
        if (meta) raw = await this.opts.storage.files.readRaw(meta.rawPath)
      } catch (err) {
        this.opts.logger.warn({ err: String(err), messageId: entry.id }, 'imap raw fetch failed')
        raw = null
      }
      rawCache.set(entry.id, raw)
      return raw
    }
    const getRoot = async (entry: mb.ImapEntry): Promise<{ raw: Buffer; root: mime.MimePart } | null> => {
      const raw = await getRaw(entry)
      if (!raw) return null
      let root = rootCache.get(entry.id)
      if (!root) {
        root = mime.parseRaw(raw).root
        rootCache.set(entry.id, root)
      }
      return { raw, root }
    }

    for (const entry of entries) {
      // \Seen is set by non-peek body fetches (unless the mailbox is read-only).
      const setsSeen = items.some((it) => {
        const up = it.toUpperCase()
        if (up === 'RFC822' || up === 'RFC822.TEXT') return true
        const body = this.parseBodyItem(it)
        return body !== null && !body.peek
      })
      if (setsSeen && !entry.read && !sel.readOnly) {
        const modseq = await mb.applyFlagChanges(this.opts.storage, s.user!.id, sel.folder, entry, { read: true })
        if (modseq !== null) this.bumpSelHighest(s, modseq)
      }

      const out: mime.Out = [`* ${entry.seq} FETCH (`]
      let first = true
      for (const spec of effectiveItems) {
        if (!first) out.push(' ')
        first = false
        const up = spec.toUpperCase()
        if (up === 'UID') {
          out.push(`UID ${entry.uid}`)
        } else if (up === 'MODSEQ') {
          out.push(`MODSEQ (${entry.modseq})`)
        } else if (up === 'FLAGS') {
          out.push(`FLAGS (${mb.flagsOf(entry).join(' ')})`)
        } else if (up === 'INTERNALDATE') {
          out.push(`INTERNALDATE ${mime.formatInternalDate(entry.receivedAt)}`)
        } else if (up === 'RFC822.SIZE') {
          out.push(`RFC822.SIZE ${entry.size}`)
        } else if (up === 'ENVELOPE') {
          const d = await getDetail(entry.id)
          out.push('ENVELOPE ')
          if (!d) out.push('NIL')
          else out.push(...mime.envelopeChunks(d))
        } else if (up === 'BODY' || up === 'BODYSTRUCTURE') {
          const parsed = await getRoot(entry)
          if (!parsed) {
            out.push(`${up} NIL`)
          } else {
            try {
              out.push(`${up} ${mime.bodyStructure(parsed.raw, up === 'BODYSTRUCTURE')}`)
            } catch {
              out.push(`${up} NIL`)
            }
          }
        } else {
          const body = this.parseBodyItem(spec)
          if (body) {
            const parsed = await getRoot(entry)
            let bytes: Buffer | null = null
            if (parsed) bytes = mime.resolveSection(parsed.raw, parsed.root, body.section)
            if (bytes === null) {
              out.push(`${body.label} NIL`)
            } else {
              if (body.partial) bytes = bytes.subarray(body.partial.origin, body.partial.origin + body.partial.count)
              out.push(`${body.label} {${bytes.length}}\r\n`)
              out.push(bytes)
            }
          } else if (up === 'RFC822' || up === 'RFC822.HEADER' || up === 'RFC822.TEXT') {
            const section = up === 'RFC822' ? '' : up === 'RFC822.HEADER' ? 'HEADER' : 'TEXT'
            const parsed = await getRoot(entry)
            let bytes: Buffer | null = null
            if (parsed) bytes = section === '' ? parsed.raw : mime.resolveSection(parsed.raw, parsed.root, section)
            if (bytes === null) {
              out.push(`BODY[${section}] NIL`)
            } else {
              out.push(`BODY[${section}] {${bytes.length}}\r\n`)
              out.push(bytes)
            }
          }
        }
      }
      out.push(')\r\n')
      this.writeOut(s, out)
    }
    this.writeLine(s, `${tag} OK ${byUid ? 'UID FETCH' : 'FETCH'} completed`)
  }

  // ---------------- STORE ----------------

  private async cmdStore(s: ImapSession, tag: string, cur: TokenCursor, byUid: boolean): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    if (sel.readOnly) return this.writeLine(s, `${tag} NO [CLIENTBUG] mailbox is read-only`)
    const setStr = cur.string()
    if (setStr === null) return this.writeLine(s, `${tag} BAD STORE requires a sequence set`)
    // Optional STORE modifier (RFC 4466): (UNCHANGEDSINCE <modseq>)
    let unchangedSince: number | null = null
    const m0 = cur.peek()
    if (m0 && m0.type === 'lparen') {
      const mods = cur.list() ?? []
      const mc = new TokenCursor(mods)
      while (!mc.atEnd()) {
        const a = mc.atom()
        if (!a) return this.writeLine(s, `${tag} BAD invalid STORE modifier`)
        if (a.toUpperCase() === 'UNCHANGEDSINCE') {
          const v = mc.string()
          if (v === null || !/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) {
            return this.writeLine(s, `${tag} BAD UNCHANGEDSINCE requires a mod-sequence`)
          }
          unchangedSince = Number(v)
        } else {
          return this.writeLine(s, `${tag} BAD unsupported STORE modifier '${a}'`)
        }
      }
    }
    const itemTok = cur.atom()
    if (itemTok === null) return this.writeLine(s, `${tag} BAD STORE requires a data item`)
    let item = itemTok.toUpperCase()
    let silent = false
    if (item.endsWith('.SILENT')) {
      silent = true
      item = item.slice(0, -'.SILENT'.length)
    }
    let mode: 'replace' | 'add' | 'remove' = 'replace'
    if (item.startsWith('+')) {
      mode = 'add'
      item = item.slice(1)
    } else if (item.startsWith('-')) {
      mode = 'remove'
      item = item.slice(1)
    }
    if (item !== 'FLAGS') return this.writeLine(s, `${tag} BAD unsupported STORE item '${itemTok}'`)

    const flagList: string[] = []
    const vt = cur.peek()
    if (vt && vt.type === 'lparen') {
      for (const t of cur.list() ?? []) {
        if (t.type === 'atom') flagList.push(t.value.toUpperCase())
      }
    } else {
      const a = cur.atom()
      if (a === null) return this.writeLine(s, `${tag} BAD STORE requires a flag list`)
      flagList.push(a.toUpperCase())
    }
    const wanted = new Set(flagList)
    const matchedSeq = this.resolveSet(setStr, sel.entries, byUid)
    if (!matchedSeq) return this.writeLine(s, `${tag} BAD invalid sequence set`)

    // UNCHANGEDSINCE is a CONDSTORE enabling command.
    if (unchangedSince !== null) this.announceHighest(s, this.enableCondstore(s))

    const failed: number[] = []
    for (const entry of sel.entries.filter((e) => matchedSeq.has(e.seq))) {
      const nextSeen = mode === 'replace' ? wanted.has('\\SEEN') : mode === 'add' ? entry.read || wanted.has('\\SEEN') : entry.read && !wanted.has('\\SEEN')
      const nextStarred = mode === 'replace' ? wanted.has('\\FLAGGED') : mode === 'add' ? entry.starred || wanted.has('\\FLAGGED') : entry.starred && !wanted.has('\\FLAGGED')
      const nextDeleted = mode === 'replace' ? wanted.has('\\DELETED') : mode === 'add' ? entry.deleted || wanted.has('\\DELETED') : entry.deleted && !wanted.has('\\DELETED')

      if (unchangedSince !== null && entry.modseq > unchangedSince) {
        // Conditional STORE failed for this message: leave it untouched and
        // report it (plus its current state, per RFC 7162 §3.1.3 SHOULD).
        failed.push(byUid ? entry.uid : entry.seq)
        this.writeLine(
          s,
          `* ${entry.seq} FETCH (UID ${entry.uid} FLAGS (${mb.flagsOf(entry).join(' ')}) MODSEQ (${entry.modseq}))`,
        )
        continue
      }
      const modseq = await mb.applyFlagChanges(this.opts.storage, s.user!.id, sel.folder, entry, {
        read: nextSeen,
        starred: nextStarred,
        deleted: nextDeleted,
      })
      if (modseq !== null) this.bumpSelHighest(s, modseq)
      const mustRespond = !silent || unchangedSince !== null
      if (mustRespond) {
        const includeCond = s.condstore || unchangedSince !== null
        const uidPart = byUid || includeCond ? `UID ${entry.uid} ` : ''
        const modseqPart = includeCond ? ` MODSEQ (${entry.modseq})` : ''
        this.writeLine(s, `* ${entry.seq} FETCH (${uidPart}FLAGS (${mb.flagsOf(entry).join(' ')})${modseqPart})`)
      }
    }
    if (failed.length > 0) {
      this.writeLine(s, `${tag} OK [MODIFIED ${compactSet(failed)}] Conditional STORE failed`)
      return
    }
    this.writeLine(s, `${tag} OK ${byUid ? 'UID STORE' : 'STORE'} completed`)
  }

  // ---------------- SEARCH ----------------

  private async cmdSearch(s: ImapSession, tag: string, cur: TokenCursor, byUid: boolean): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    // Extended SEARCH result options: RETURN (ALL|COUNT|MIN|MAX) — RFC 4731.
    let extended = false
    let requestedOpts: string[] = []
    const rt = cur.peek()
    if (rt && rt.type === 'atom' && rt.value.toUpperCase() === 'RETURN') {
      cur.next()
      const ot = cur.peek()
      if (!ot || ot.type !== 'lparen') {
        return this.writeLine(s, `${tag} BAD RETURN requires a result option list`)
      }
      const opts = cur.list() ?? []
      for (const tok of opts) {
        if (tok.type !== 'atom') return this.writeLine(s, `${tag} BAD invalid RETURN result option`)
        const o = tok.value.toUpperCase()
        if (!['ALL', 'MIN', 'MAX', 'COUNT'].includes(o)) {
          return this.writeLine(s, `${tag} BAD unsupported RETURN option '${tok.value}'`)
        }
        requestedOpts.push(o)
      }
      if (requestedOpts.length === 0) requestedOpts = ['ALL']
      extended = true
    }
    if (!cur.atEnd()) {
      const maybe = cur.peek()
      if (maybe && maybe.type === 'atom' && maybe.value.toUpperCase() === 'CHARSET') {
        cur.next()
        const charset = cur.string() ?? ''
        if (!['UTF-8', 'US-ASCII', 'UTF8'].includes(charset.toUpperCase())) {
          return this.writeLine(s, `${tag} NO [BADCHARSET (UTF-8 US-ASCII)] unsupported charset`)
        }
      }
    }
    const entries = sel.entries
    const ctx = this.newSearchContext(entries, byUid)
    let preds: SearchPred[]
    try {
      preds = await this.parseSearchKeys(cur, ctx, 'SEARCH')
    } catch (err) {
      if (err instanceof BadCommand) return this.writeLine(s, `${tag} BAD ${err.message}`)
      throw err
    }
    if (preds.length === 0) return this.writeLine(s, `${tag} BAD SEARCH requires at least one key`)
    const usedModseq = ctx.usedModseq

    // SEARCH MODSEQ is a CONDSTORE enabling command.
    if (usedModseq) this.announceHighest(s, this.enableCondstore(s))

    const matched: mb.ImapEntry[] = []
    for (const e of entries) {
      let ok = true
      for (const p of preds) {
        if (!(await p(e))) {
          ok = false
          break
        }
      }
      if (ok) matched.push(e)
    }
    const nums = matched.map((e) => (byUid ? e.uid : e.seq))
    const highestModseq = matched.reduce((mx, e) => Math.max(mx, e.modseq), 0)

    if (extended) {
      const wants = new Set(requestedOpts)
      const parts: string[] = []
      // RFC 4731 §3.1: COUNT is always included in an ESEARCH response.
      parts.push('COUNT', String(matched.length))
      if (wants.has('ALL') && nums.length > 0) parts.push('ALL', compactSet(nums))
      if (nums.length > 0) {
        let minNum = Infinity
        let maxNum = -Infinity
        let minEntry: mb.ImapEntry | null = null
        let maxEntry: mb.ImapEntry | null = null
        for (const e of matched) {
          const n = byUid ? e.uid : e.seq
          if (n < minNum) {
            minNum = n
            minEntry = e
          }
          if (n > maxNum) {
            maxNum = n
            maxEntry = e
          }
        }
        if (wants.has('MIN')) parts.push('MIN', String(minNum))
        if (wants.has('MAX')) parts.push('MAX', String(maxNum))
        if (usedModseq) {
          // RFC 4731 §3.2 / RFC 7162 §3.1.10: MODSEQ result option semantics.
          const hasAllOrCount = wants.has('ALL') || wants.has('COUNT')
          let modseqResult = highestModseq
          if (!hasAllOrCount && wants.has('MIN') && wants.has('MAX')) {
            modseqResult = Math.max(minEntry?.modseq ?? 0, maxEntry?.modseq ?? 0)
          } else if (!hasAllOrCount && wants.has('MIN')) {
            modseqResult = minEntry?.modseq ?? 0
          } else if (!hasAllOrCount && wants.has('MAX')) {
            modseqResult = maxEntry?.modseq ?? 0
          }
          parts.push('MODSEQ', String(modseqResult))
        }
      }
      const uidFlag = byUid ? ' UID' : ''
      this.writeLine(s, `* ESEARCH (TAG "${tag}")${uidFlag} ${parts.join(' ')}`)
    } else if (nums.length === 0) {
      this.writeLine(s, '* SEARCH')
    } else if (usedModseq) {
      this.writeLine(s, `* SEARCH ${nums.join(' ')} (MODSEQ ${highestModseq})`)
    } else {
      this.writeLine(s, `* SEARCH ${nums.join(' ')}`)
    }
    this.writeLine(s, `${tag} OK ${byUid ? 'UID SEARCH' : 'SEARCH'} completed`)
  }

  // ---------------- search key parser (shared by SEARCH / SORT / THREAD) ----------------

  private newSearchContext(entries: mb.ImapEntry[], byUid: boolean): SearchContext {
    const detailCache = new Map<string, mb.ImapDetail | null>()
    return {
      entries,
      byUid,
      usedModseq: false,
      getDetail: async (id: string) => {
        if (!detailCache.has(id)) detailCache.set(id, await mb.loadDetail(this.opts.storage, id))
        return detailCache.get(id) ?? null
      },
    }
  }

  private async parseSearchKeys(cur: TokenCursor, ctx: SearchContext, label: string): Promise<SearchPred[]> {
    const preds: SearchPred[] = []
    while (!cur.atEnd()) preds.push(await this.parseSearchKey(cur, ctx, label))
    return preds
  }

  /** One search-key (RFC 3501 §6.4.4 grammar), recursive for NOT/OR/parentheses. */
  private async parseSearchKey(c: TokenCursor, ctx: SearchContext, label: string): Promise<SearchPred> {
    const t = c.peek()
    if (!t) throw new BadCommand(`${label} missing key`)
    if (t.type === 'lparen') {
      const inner = c.list() ?? []
      const ic = new TokenCursor(inner)
      const preds: SearchPred[] = []
      while (!ic.atEnd()) preds.push(await this.parseSearchKey(ic, ctx, label))
      return async (e) => {
        for (const p of preds) if (!(await p(e))) return false
        return true
      }
    }
    const tok = c.next()!
    if (tok.type !== 'atom') throw new BadCommand(`${label} keys must be atoms`)
    const key = tok.value.toUpperCase()
    const strArg = (): string => {
      const v = c.string()
      if (v === null) throw new BadCommand(`${label} ${key} requires a string argument`)
      return v
    }
    const includesCi = (haystack: string, needle: string): boolean =>
      haystack.toLowerCase().includes(needle.toLowerCase())
    /** Sent date from the Date header when parseable, else the stored receivedAt. */
    const sentDayOf = async (e: mb.ImapEntry): Promise<number> => {
      const d = await ctx.getDetail(e.id)
      const raw = d?.headers['date']
      if (raw) {
        const ms = Date.parse(raw)
        if (!Number.isNaN(ms)) {
          const dt = new Date(ms)
          return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())
        }
      }
      return dayOfIso(e.receivedAt)
    }
    switch (key) {
      case 'ALL':
        return () => true
      case 'SEEN':
        return (e) => e.read
      case 'UNSEEN':
        return (e) => !e.read
      case 'FLAGGED':
        return (e) => e.starred
      case 'UNFLAGGED':
        return (e) => !e.starred
      case 'DELETED':
        return (e) => e.deleted
      case 'UNDELETED':
        return (e) => !e.deleted
      case 'ANSWERED':
      case 'DRAFT':
      case 'RECENT':
      case 'NEW':
        return () => false
      case 'UNANSWERED':
      case 'UNDRAFT':
      case 'OLD':
        return () => true
      case 'KEYWORD':
        strArg()
        return () => false
      case 'UNKEYWORD':
        strArg()
        return () => true
      case 'MODSEQ': {
        // MODSEQ [<entry-name> <entry-type-req>] <mod-sequence-valzer>
        let val = strArg()
        if (!/^\d+$/.test(val)) {
          const entryType = strArg().toUpperCase()
          if (!['SHARED', 'PRIV', 'ALL'].includes(entryType)) {
            throw new BadCommand(`${label} MODSEQ has an invalid entry type`)
          }
          val = strArg()
        }
        if (!/^\d+$/.test(val) || !Number.isSafeInteger(Number(val))) {
          throw new BadCommand(`${label} MODSEQ requires a mod-sequence`)
        }
        const threshold = Number(val)
        ctx.usedModseq = true
        return (e) => e.modseq >= threshold
      }
      case 'FROM': {
        const needle = strArg()
        return (e) => includesCi(e.from, needle)
      }
      case 'SUBJECT': {
        const needle = strArg()
        return (e) => includesCi(e.subject, needle)
      }
      case 'TO': {
        const needle = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          return d ? includesCi(d.to.join(', '), needle) : false
        }
      }
      case 'CC': {
        const needle = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          return d ? includesCi(d.cc.join(', '), needle) : false
        }
      }
      case 'BCC': {
        const needle = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          return d ? includesCi(d.bcc.join(', '), needle) : false
        }
      }
      case 'BODY': {
        const needle = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          return d ? includesCi(d.bodyText, needle) : false
        }
      }
      case 'TEXT': {
        const needle = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          if (!d) return false
          return (
            includesCi(e.subject, needle) ||
            includesCi(e.from, needle) ||
            includesCi(d.to.join(', '), needle) ||
            includesCi(d.cc.join(', '), needle) ||
            includesCi(d.bcc.join(', '), needle) ||
            includesCi(d.bodyText, needle)
          )
        }
      }
      case 'HEADER': {
        const name = strArg().toLowerCase()
        const value = strArg()
        return async (e) => {
          const d = await ctx.getDetail(e.id)
          if (!d) return false
          const hv = d.headers[name]
          if (hv === undefined) return false
          return value === '' ? hv.length > 0 : includesCi(hv, value)
        }
      }
      case 'LARGER': {
        const n = Number(strArg())
        return (e) => e.size > n
      }
      case 'SMALLER': {
        const n = Number(strArg())
        return (e) => e.size < n
      }
      case 'SINCE':
      case 'BEFORE':
      case 'ON': {
        const day = parseImapDate(strArg())
        if (day === null) throw new BadCommand(`${label} ${key} requires a valid date`)
        return (e) => {
          const d = dayOfIso(e.receivedAt)
          if (key === 'SINCE') return d >= day
          if (key === 'BEFORE') return d < day
          return d === day
        }
      }
      case 'SENTON':
      case 'SENTSINCE':
      case 'SENTBEFORE': {
        const day = parseImapDate(strArg())
        if (day === null) throw new BadCommand(`${label} ${key} requires a valid date`)
        return async (e) => {
          const d = await sentDayOf(e)
          if (key === 'SENTSINCE') return d >= day
          if (key === 'SENTBEFORE') return d < day
          return d === day
        }
      }
      case 'UID': {
        const setText = strArg()
        const uidSet = this.resolveSet(setText, ctx.entries, true)
        if (!uidSet) throw new BadCommand(`${label} UID requires a valid set`)
        return (e) => uidSet.has(e.seq)
      }
      case 'NOT': {
        const inner = await this.parseSearchKey(c, ctx, label)
        return async (e) => !(await inner(e))
      }
      case 'OR': {
        const a = await this.parseSearchKey(c, ctx, label)
        const b = await this.parseSearchKey(c, ctx, label)
        return async (e) => (await a(e)) || (await b(e))
      }
      default: {
        if (/^[\d*:,]+$/.test(tok.value)) {
          const set = this.resolveSet(tok.value, ctx.entries, ctx.byUid)
          if (!set) throw new BadCommand(`${label} invalid sequence set`)
          return (e) => set.has(e.seq)
        }
        throw new BadCommand(`unsupported ${label} key '${tok.value}'`)
      }
    }
  }

  /** Evaluate a predicate list against every entry (AND semantics). */
  private async matchEntries(entries: mb.ImapEntry[], preds: SearchPred[]): Promise<mb.ImapEntry[]> {
    const matched: mb.ImapEntry[] = []
    for (const e of entries) {
      let ok = true
      for (const p of preds) {
        if (!(await p(e))) {
          ok = false
          break
        }
      }
      if (ok) matched.push(e)
    }
    return matched
  }

  // ---------------- SORT / THREAD (RFC 5256) ----------------

  private async cmdSort(s: ImapSession, tag: string, cur: TokenCursor, byUid: boolean): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    const criteriaToks = cur.list()
    if (!criteriaToks) return this.writeLine(s, `${tag} BAD SORT requires a sort criteria list`)
    const allowed = new Set(['ARRIVAL', 'CC', 'DATE', 'FROM', 'SIZE', 'SUBJECT', 'TO'])
    const criteria: Array<{ key: string; reverse: boolean }> = []
    const cc = new TokenCursor(criteriaToks)
    while (!cc.atEnd()) {
      const tok = cc.next()!
      if (tok.type !== 'atom') return this.writeLine(s, `${tag} BAD invalid sort criterion`)
      let key = tok.value.toUpperCase()
      let reverse = false
      if (key === 'REVERSE') {
        const next = cc.next()
        if (!next || next.type !== 'atom') return this.writeLine(s, `${tag} BAD REVERSE requires a sort key`)
        key = next.value.toUpperCase()
        reverse = true
      }
      if (!allowed.has(key)) return this.writeLine(s, `${tag} BAD unsupported sort key '${key}'`)
      criteria.push({ key, reverse })
    }
    if (criteria.length === 0) return this.writeLine(s, `${tag} BAD SORT requires at least one sort criterion`)
    const charset = cur.string()
    if (charset === null) return this.writeLine(s, `${tag} BAD SORT requires a charset`)
    if (!['UTF-8', 'US-ASCII', 'UTF8'].includes(charset.toUpperCase())) {
      return this.writeLine(s, `${tag} NO [BADCHARSET (UTF-8 US-ASCII)] unsupported charset`)
    }
    const ctx = this.newSearchContext(sel.entries, byUid)
    let preds: SearchPred[]
    try {
      preds = await this.parseSearchKeys(cur, ctx, 'SORT')
    } catch (err) {
      if (err instanceof BadCommand) return this.writeLine(s, `${tag} BAD ${err.message}`)
      throw err
    }
    if (preds.length === 0) return this.writeLine(s, `${tag} BAD SORT requires search criteria`)
    if (ctx.usedModseq) this.announceHighest(s, this.enableCondstore(s))
    const matched = await this.matchEntries(sel.entries, preds)

    interface SortRow {
      e: mb.ImapEntry
      vals: Array<string | number>
    }
    const rows: SortRow[] = []
    for (const e of matched) {
      let detail: mb.ImapDetail | null = null
      for (const c of criteria) {
        if (c.key === 'TO' || c.key === 'CC') {
          detail = await ctx.getDetail(e.id)
          break
        }
      }
      const vals: Array<string | number> = criteria.map((c) => {
        switch (c.key) {
          case 'ARRIVAL':
          case 'DATE': {
            const ms = Date.parse(e.receivedAt)
            return Number.isNaN(ms) ? 0 : ms
          }
          case 'SIZE':
            return e.size
          case 'SUBJECT':
            return baseSubject(e.subject).toLowerCase()
          case 'FROM':
            return e.from.toLowerCase()
          case 'TO':
            return (detail?.to ?? []).join(', ').toLowerCase()
          case 'CC':
            return (detail?.cc ?? []).join(', ').toLowerCase()
          default:
            return ''
        }
      })
      rows.push({ e, vals })
    }
    const compareVals = (a: string | number, b: string | number): number => {
      if (typeof a === 'number' && typeof b === 'number') return a - b
      const as = String(a)
      const bs = String(b)
      return as < bs ? -1 : as > bs ? 1 : 0
    }
    rows.sort((x, y) => {
      for (let i = 0; i < criteria.length; i++) {
        let r = compareVals(x.vals[i]!, y.vals[i]!)
        if (criteria[i]!.reverse) r = -r
        if (r !== 0) return r
      }
      // RFC 5256 §2.2: tie-break by ascending message number (sequence number order)
      return x.e.seq - y.e.seq
    })
    const nums = rows.map((r) => (byUid ? r.e.uid : r.e.seq))
    this.writeLine(s, nums.length > 0 ? `* SORT ${nums.join(' ')}` : '* SORT')
    this.writeLine(s, `${tag} OK ${byUid ? 'UID SORT' : 'SORT'} completed`)
  }

  private async cmdThread(s: ImapSession, tag: string, cur: TokenCursor, byUid: boolean): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    const algoTok = cur.atom()
    const algo = (algoTok ?? '').toUpperCase()
    if (algo !== 'ORDEREDSUBJECT' && algo !== 'REFERENCES') {
      return this.writeLine(s, `${tag} BAD unsupported THREAD algorithm '${algoTok ?? ''}'`)
    }
    const charset = cur.string()
    if (charset === null) return this.writeLine(s, `${tag} BAD THREAD requires a charset`)
    if (!['UTF-8', 'US-ASCII', 'UTF8'].includes(charset.toUpperCase())) {
      return this.writeLine(s, `${tag} NO [BADCHARSET (UTF-8 US-ASCII)] unsupported charset`)
    }
    const ctx = this.newSearchContext(sel.entries, byUid)
    let preds: SearchPred[]
    try {
      preds = await this.parseSearchKeys(cur, ctx, 'THREAD')
    } catch (err) {
      if (err instanceof BadCommand) return this.writeLine(s, `${tag} BAD ${err.message}`)
      throw err
    }
    if (preds.length === 0) return this.writeLine(s, `${tag} BAD THREAD requires search criteria`)
    if (ctx.usedModseq) this.announceHighest(s, this.enableCondstore(s))
    const matched = await this.matchEntries(sel.entries, preds)
    const num = (e: mb.ImapEntry): number => (byUid ? e.uid : e.seq)
    if (matched.length === 0) {
      this.writeLine(s, '* THREAD')
      return this.writeLine(s, `${tag} OK ${byUid ? 'UID THREAD' : 'THREAD'} completed`)
    }

    const dateCache = new Map<string, number>()
    const dateOf = async (e: mb.ImapEntry): Promise<number> => {
      const cached = dateCache.get(e.id)
      if (cached !== undefined) return cached
      const d = await ctx.getDetail(e.id)
      let ms = Number.NaN
      const raw = d?.headers['date']
      if (raw) ms = Date.parse(raw)
      if (Number.isNaN(ms)) ms = Date.parse(e.receivedAt)
      const val = Number.isNaN(ms) ? 0 : ms
      dateCache.set(e.id, val)
      return val
    }

    if (algo === 'ORDEREDSUBJECT') {
      const groups = new Map<string, mb.ImapEntry[]>()
      for (const e of matched) {
        const base = baseSubject(e.subject).toLowerCase()
        const key = base === '' ? `\u0000${e.uid}` : base
        const arr = groups.get(key) ?? []
        arr.push(e)
        groups.set(key, arr)
      }
      const dates = new Map<mb.ImapEntry, number>()
      for (const e of matched) dates.set(e, await dateOf(e))
      const ordered = Array.from(groups.values()).map((g) => {
        g.sort((a, b) => dates.get(a)! - dates.get(b)! || a.seq - b.seq)
        return g
      })
      ordered.sort((a, b) => dates.get(a[0]!)! - dates.get(b[0]!)! || a[0]!.seq - b[0]!.seq)
      const rendered = ordered.map((g) => `(${g.map((e) => num(e)).join(' ')})`)
      this.writeLine(s, `* THREAD ${rendered.join('')}`)
      return this.writeLine(s, `${tag} OK ${byUid ? 'UID THREAD' : 'THREAD'} completed`)
    }

    // REFERENCES algorithm: Message-ID / References / In-Reply-To graph with ghost
    // nodes for missing ancestors (RFC 5256 §2.2).
    interface TNode {
      id: string
      entry: mb.ImapEntry | null
      children: TNode[]
      parent: TNode | null
      date: number
    }
    const byId = new Map<string, TNode>()
    const allNodes: TNode[] = []
    const ensureNode = (id: string, date = 0): TNode => {
      let n = byId.get(id)
      if (!n) {
        n = { id, entry: null, children: [], parent: null, date }
        byId.set(id, n)
        allNodes.push(n)
      }
      return n
    }
    const realNodes = new Map<mb.ImapEntry, TNode>()
    for (const e of matched) {
      const d = await ctx.getDetail(e.id)
      const date = await dateOf(e)
      const mid = d?.messageId?.trim() || null
      let node: TNode
      if (mid) {
        const existing = byId.get(mid)
        if (!existing) {
          node = ensureNode(mid, date)
          node.entry = e
          node.date = date
        } else if (existing.entry === null) {
          existing.entry = e
          existing.date = date
          node = existing
        } else {
          // duplicate Message-ID: own root node
          node = { id: mid, entry: e, children: [], parent: null, date }
          allNodes.push(node)
        }
      } else {
        node = { id: `\u0000${e.id}`, entry: e, children: [], parent: null, date }
        allNodes.push(node)
      }
      realNodes.set(e, node)
    }
    const isAncestor = (anc: TNode, node: TNode): boolean => {
      let cur: TNode | null = node.parent
      while (cur) {
        if (cur === anc) return true
        cur = cur.parent
      }
      return false
    }
    const link = (parent: TNode, child: TNode): void => {
      if (parent === child || child.parent || isAncestor(child, parent)) return
      parent.children.push(child)
      child.parent = parent
    }
    for (const e of [...matched].sort((a, b) => a.seq - b.seq)) {
      const node = realNodes.get(e)!
      const d = await ctx.getDetail(e.id)
      const rawRefs: string[] = []
      for (const r of d?.references ?? []) if (typeof r === 'string' && r.trim()) rawRefs.push(r.trim())
      if (d?.inReplyTo && d.inReplyTo.trim()) rawRefs.push(d.inReplyTo.trim())
      const mid = d?.messageId?.trim() || null
      const refs = [...new Set(rawRefs)].filter((r) => r !== mid)
      if (refs.length === 0) continue
      const chain: TNode[] = refs.map((id) => ensureNode(id))
      for (let i = 0; i < chain.length - 1; i++) link(chain[i]!, chain[i + 1]!)
      link(chain[chain.length - 1]!, node)
    }

    // Flatten ghost nodes: a ghost with a parent hands its children to that parent;
    // a ghost root with one child promotes it, a ghost root with several children
    // stays and renders as nested threads (RFC 5256 example `((3)(5))`).
    let roots: TNode[] = allNodes.filter((n) => n.parent === null)
    for (let pass = 0; pass < 20; pass++) {
      let changed = false
      for (const n of allNodes) {
        for (let i = 0; i < n.children.length; i++) {
          const ch = n.children[i]!
          if (ch.entry === null) {
            const promoted = ch.children.filter((g) => g.parent === ch)
            for (const g of promoted) g.parent = n
            n.children.splice(i, 1, ...promoted)
            ch.children = []
            changed = true
            break
          }
        }
        if (changed) break
      }
      if (changed) {
        roots = allNodes.filter((n) => n.parent === null)
        continue
      }
      roots = allNodes.filter((n) => n.parent === null && (n.entry !== null || n.children.length > 0))
      for (let i = 0; i < roots.length; i++) {
        const r = roots[i]!
        if (r.entry === null && r.children.length === 1) {
          const only = r.children[0]!
          only.parent = null
          r.children = []
          roots.splice(i, 1, only)
          changed = true
          break
        }
      }
      if (!changed) break
    }

    const subtreeDate = (n: TNode): number =>
      n.entry !== null ? n.date : childrenDate(n.children)
    const childrenDate = (kids: TNode[]): number => {
      let min = Number.POSITIVE_INFINITY
      for (const k of kids) min = Math.min(min, subtreeDate(k))
      return Number.isFinite(min) ? min : 0
    }
    const firstNum = (n: TNode): number => {
      if (n.entry !== null) return num(n.entry)
      for (const c of n.children) {
        const v = firstNum(c)
        if (v > 0) return v
      }
      return 0
    }
    const sortTree = (nodes: TNode[]): void => {
      nodes.sort((a, b) => subtreeDate(a) - subtreeDate(b) || firstNum(a) - firstNum(b))
      for (const n of nodes) sortTree(n.children)
    }
    sortTree(roots)

    const render = (n: TNode): string => {
      if (n.entry === null) {
        return `(${n.children.map(render).join('')})`
      }
      const members: number[] = [num(n.entry)]
      let cur = n
      while (cur.children.length === 1) {
        const child = cur.children[0]!
        if (child.entry === null) break
        members.push(num(child.entry))
        cur = child
      }
      let out = `(${members.join(' ')}`
      if (cur.children.length > 1) out += ` ${cur.children.map(render).join('')}`
      out += ')'
      return out
    }
    this.writeLine(s, `* THREAD ${roots.map(render).join('')}`)
    this.writeLine(s, `${tag} OK ${byUid ? 'UID THREAD' : 'THREAD'} completed`)
  }

  // ---------------- COPY / MOVE / EXPUNGE ----------------

  private emitExpunges(s: ImapSession, entries: mb.ImapEntry[], removedSeqs: Set<number>): void {
    let removedBefore = 0
    for (const e of entries) {
      if (removedSeqs.has(e.seq)) {
        this.writeLine(s, `* ${e.seq - removedBefore} EXPUNGE`)
        removedBefore++
      }
    }
  }

  private async cmdCopyMove(
    s: ImapSession,
    tag: string,
    cur: TokenCursor,
    byUid: boolean,
    move: boolean,
  ): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    if (move && sel.readOnly) return this.writeLine(s, `${tag} NO [CLIENTBUG] mailbox is read-only`)
    const setStr = cur.string()
    const rawName = cur.string()
    if (setStr === null || rawName === null) {
      return this.writeLine(s, `${tag} BAD ${move ? 'MOVE' : 'COPY'} requires a sequence set and mailbox`)
    }
    const dst = await mb.resolveFolder(this.opts.storage, s.user!.id, decodeUtf7(rawName))
    if (!dst) return this.writeLine(s, `${tag} NO [TRYCREATE] no such mailbox`)
    const matchedSeq = this.resolveSet(setStr, sel.entries, byUid)
    if (!matchedSeq) return this.writeLine(s, `${tag} BAD invalid sequence set`)
    const entries = sel.entries.filter((e) => matchedSeq.has(e.seq))
    if (entries.length === 0) {
      return this.writeLine(s, `${tag} OK ${byUid ? 'UID ' : ''}${move ? 'MOVE' : 'COPY'} completed`)
    }
    const sameMailbox = dst.id === sel.folder.id

    if (move && !sameMailbox) {
      const res = await mb.moveMessages(this.opts.storage, s.user!.id, sel.folder, dst, entries)
      this.bumpSelHighest(s, res.highestmodseq)
      if (s.qresync) {
        if (res.expunged.length > 0) {
          this.writeLine(s, `* VANISHED ${compactSet(res.expunged.map((x) => x.uid))}`)
        }
      } else {
        const removed = new Set(entries.map((e) => e.seq))
        this.emitExpunges(s, sel.entries, removed)
      }
      const removed = new Set(entries.map((e) => e.seq))
      sel.entries = sel.entries.filter((e) => !removed.has(e.seq))
      sel.entries.forEach((e, idx) => {
        e.seq = idx + 1
      })
    } else if (!move) {
      await mb.copyMessages(this.opts.storage, s.user!.id, dst, entries)
    }

    // UIDPLUS COPYUID is returned for COPY, UID COPY, MOVE and UID MOVE: the
    // mapping is always between source UIDs and destination UIDs.
    const srcUids = entries.map((e) => e.uid)
    const dstUids: number[] = []
    let destValidity = 0
    for (const e of entries) {
      const ensured = await mb.ensureUidForMessage(this.opts.storage, s.user!.id, dst, e.id)
      destValidity = ensured.uidvalidity
      dstUids.push(ensured.uid)
    }
    const uidPlus = dstUids.length > 0 ? ` [COPYUID ${destValidity} ${compactSet(srcUids)} ${compactSet(dstUids)}]` : ''
    if (!move && sameMailbox) await this.refreshSelected(s)
    this.writeLine(s, `${tag} OK${uidPlus} ${byUid ? 'UID ' : ''}${move ? 'MOVE' : 'COPY'} completed`)
  }

  private async cmdExpunge(
    s: ImapSession,
    tag: string,
    mode: { type: 'uid-set'; text: string } | null,
  ): Promise<void> {
    const sel = this.requireSelected(s, tag)
    if (!sel) return
    if (sel.readOnly) return this.writeLine(s, `${tag} NO [CLIENTBUG] mailbox is read-only`)
    let allowed: Set<number> | null = null
    if (mode) {
      allowed = this.resolveSet(mode.text, sel.entries, true)
      if (!allowed) return this.writeLine(s, `${tag} BAD invalid UID set`)
    }
    const toRemove = sel.entries.filter((e) => e.deleted && (allowed === null || allowed.has(e.seq)))
    let expungedCount = 0
    if (toRemove.length > 0) {
      const res = await mb.expungeEntries(this.opts.storage, s.user!.id, sel.folder, toRemove)
      expungedCount = res.expunged.length
      this.bumpSelHighest(s, res.highestmodseq)
      if (s.qresync) {
        const uids = res.expunged.map((x) => x.uid)
        if (uids.length > 0) this.writeLine(s, `* VANISHED ${compactSet(uids)}`)
      } else {
        const removed = new Set(toRemove.map((e) => e.seq))
        this.emitExpunges(s, sel.entries, removed)
      }
      const removed = new Set(toRemove.map((e) => e.seq))
      sel.entries = sel.entries.filter((e) => !removed.has(e.seq))
      sel.entries.forEach((e, idx) => {
        e.seq = idx + 1
      })
    }
    if (s.qresync && expungedCount > 0) {
      this.writeLine(s, `${tag} OK [HIGHESTMODSEQ ${sel.highestmodseq}] EXPUNGE completed`)
    } else {
      this.writeLine(s, `${tag} OK EXPUNGE completed`)
    }
  }

  // ---------------- IDLE / async refresh ----------------

  private async cmdIdle(s: ImapSession, tag: string): Promise<void> {
    if (!this.requireAuth(s, tag)) return
    this.writeLine(s, '+ idling')
    await new Promise<void>((resolve) => {
      s.idle = { resolve: () => resolve() }
    })
    if (s.closed) return
    this.writeLine(s, `${tag} OK IDLE terminated`)
  }

  /**
   * Re-sync the selected mailbox and announce new/vanished messages.
   * Called on NOOP and from the bus handler for idling sessions.
   */
  private async refreshSelected(s: ImapSession): Promise<void> {
    const sel = s.selected
    if (!sel || !s.user || s.refreshing || s.closed) return
    s.refreshing = true
    try {
      const view = await mb.syncMailbox(this.opts.storage, s.user.id, sel.folder)
      const oldByUid = new Map(sel.entries.map((e) => [e.uid, e]))
      const newByUid = new Map(view.entries.map((e) => [e.uid, e]))
      const added = view.entries.filter((e) => !oldByUid.has(e.uid))
      const vanished = sel.entries.filter((e) => !newByUid.has(e.uid))
      if (vanished.length > 0) {
        if (s.qresync) {
          this.writeLine(s, `* VANISHED ${compactSet(vanished.map((e) => e.uid))}`)
        } else {
          const removed = new Set(vanished.map((e) => e.seq))
          this.emitExpunges(s, sel.entries, removed)
        }
      }
      const flagChanged = view.entries.filter((e) => {
        const old = oldByUid.get(e.uid)
        return old !== undefined && (old.read !== e.read || old.starred !== e.starred || old.deleted !== e.deleted)
      })
      sel.entries = view.entries
      sel.uidvalidity = view.uidvalidity
      sel.uidnext = view.uidnext
      sel.highestmodseq = Math.max(sel.highestmodseq, view.highestmodseq)
      if (added.length > 0) {
        this.writeLine(s, `* ${view.entries.length} EXISTS`)
        this.writeLine(s, `* ${added.length} RECENT`)
      }
      if (s.condstore) {
        for (const e of flagChanged) {
          this.writeLine(s, `* ${e.seq} FETCH (UID ${e.uid} FLAGS (${mb.flagsOf(e).join(' ')}) MODSEQ (${e.modseq}))`)
        }
      }
    } catch (err) {
      this.opts.logger.warn({ err: String(err) }, 'imap mailbox refresh failed (contained)')
    } finally {
      s.refreshing = false
    }
  }

  private async onMessageIngested(meta: StoredMessageMeta): Promise<void> {
    if (this.sessions.size === 0) return
    for (const s of Array.from(this.sessions)) {
      if (s.closed || !s.idle || s.state !== 'selected' || !s.selected || !s.user) continue
      try {
        await this.refreshSelected(s)
      } catch (err) {
        this.opts.logger.warn({ err: String(err), messageId: meta.id }, 'imap idle notification failed (contained)')
      }
    }
  }
}