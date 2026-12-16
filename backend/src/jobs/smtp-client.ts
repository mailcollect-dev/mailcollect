// Minimal outbound SMTP client over node:net (no new deps — task brief).
// Used by the release relay for both 'replay' (re-inject into the local
// listener) and 'forward' (hand off to the configured upstream relay).
// The command sequence mirrors backend/src/smtp/__tests__/helpers/smtp-client.ts
// but is production-shaped: bounded timeouts, dot-stuffed payloads, and
// every non-2xx server answer becomes a thrown SmtpSendError the relay maps
// to UPSTREAM_UNAVAILABLE.
import { connect, type Socket } from 'node:net'

export interface SmtpSendOptions {
  host: string
  port: number
  /** Envelope reverse-path (MAIL FROM); '' = null sender (<>). */
  mailFrom: string
  rcptTo: string[]
  /** Original MIME bytes — normalised to CRLF and dot-stuffed here. */
  raw: Buffer
  ehloHost?: string
  timeoutMs?: number
}

export class SmtpSendError extends Error {
  readonly responseCode?: number
  constructor(message: string, responseCode?: number) {
    super(message)
    this.name = 'SmtpSendError'
    this.responseCode = responseCode
  }
}

/** Normalize to CRLF and byte-stuff leading dots (RFC 5321 §4.5.2). */
export function dotStuff(raw: Buffer): string {
  const text = raw
    .toString('utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\r\n')
  return text
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n')
}

interface Reply {
  code: number
  text: string
}

export async function sendRawMail(opts: SmtpSendOptions): Promise<void> {
  if (opts.rcptTo.length === 0) {
    throw new SmtpSendError('smtp send requires at least one recipient')
  }
  const timeoutMs = opts.timeoutMs ?? 15_000
  const ehloHost = opts.ehloHost ?? 'mailcollect'

  const sock: Socket = connect({ host: opts.host, port: opts.port })
  sock.setNoDelay(true)

  const pending: Buffer[] = []
  const waiters: Array<{
    match: (text: string) => boolean
    resolve: (text: string) => void
    reject: (err: Error) => void
  }> = []

  sock.on('data', (chunk: Buffer) => {
    pending.push(chunk)
    drainWaiters()
  })
  sock.on('error', () => {
    /* surfaced through waiter rejections */
  })
  sock.on('close', () => {
    for (const w of waiters) w.reject(new SmtpSendError('smtp connection closed'))
    waiters.length = 0
  })

  function drainWaiters(): void {
    if (waiters.length === 0) return
    const text = Buffer.concat(pending).toString('utf8')
    for (let i = 0; i < waiters.length; i++) {
      const w = waiters[i]!
      if (w.match(text)) {
        pending.length = 0
        waiters.splice(i, 1)
        w.resolve(text)
        return
      }
    }
  }

  /** Resolve when buffered data holds a final reply line (NNN + space). */
  function readReply(expectedCode?: number): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const match = (text: string): boolean =>
        text
          .split('\r\n')
          .some((line) => (expectedCode === undefined ? /^\d{3} /.test(line) : line.startsWith(`${expectedCode} `)))
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.match === match)
        if (idx >= 0) waiters.splice(idx, 1)
        reject(new SmtpSendError(`smtp read timeout (waiting for ${expectedCode ?? 'reply'}) from ${opts.host}:${opts.port}`))
      }, timeoutMs)
      waiters.push({
        match,
        resolve: (text) => {
          clearTimeout(timer)
          const lines = text.split('\r\n').filter((l) => l.length > 0)
          const finalLine = lines[lines.length - 1] ?? ''
          resolve({ code: Number(finalLine.slice(0, 3)), text: finalLine })
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      drainWaiters()
    })
  }

  /** Write a command and require an accepting (2xx) final reply. */
  async function command(line: string, accept: (code: number) => boolean): Promise<Reply> {
    sock.write(`${line}\r\n`)
    const reply = await readReply()
    if (!accept(reply.code)) {
      throw new SmtpSendError(`smtp ${line.split(' ')[0]} rejected: ${reply.text}`, reply.code)
    }
    return reply
  }

  const accept2xx = (code: number): boolean => code >= 200 && code < 300

  try {
    const greeting = await readReply()
    if (greeting.code < 200 || greeting.code >= 400) {
      throw new SmtpSendError(`smtp server refused the connection: ${greeting.text}`, greeting.code)
    }
    // EHLO first (SIZE etc. ride on it); plain 2xx is enough, HELO fallback
    // only matters for servers that reject EHLO outright.
    const ehlo = await command(`EHLO ${ehloHost}`, accept2xx).catch(() => null)
    if (!ehlo) await command(`HELO ${ehloHost}`, accept2xx)
    await command(`MAIL FROM:<${opts.mailFrom}>`, accept2xx)
    for (const rcpt of opts.rcptTo) {
      await command(`RCPT TO:<${rcpt}>`, accept2xx)
    }
    await command('DATA', (code) => code === 354)
    sock.write(`${dotStuff(opts.raw)}\r\n.\r\n`)
    // Read the post-DATA completion reply — never write a line first, an
    // empty line would be a bogus command.
    const completion = await readReply()
    if (completion.code < 200 || completion.code >= 300) {
      throw new SmtpSendError(`smtp DATA rejected: ${completion.text}`, completion.code)
    }
    sock.end('QUIT\r\n')
  } catch (err) {
    sock.destroy()
    throw err
  }
}
