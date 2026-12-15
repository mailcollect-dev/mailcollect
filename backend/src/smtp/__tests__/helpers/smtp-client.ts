// Tiny raw-SMTP client over node:net — no new deps (task brief). Drives the
// exact command sequence under test and returns the final response line(s)
// for each command so the tests can assert status codes.
import { connect, type Socket } from 'node:net'

export interface SmtpReply {
  code: number
  text: string
}

export class SmtpTestClient {
  private sock: Socket
  private pending: Buffer[] = []
  private waiters: Array<{
    match: (text: string) => boolean
    resolve: (text: string) => void
    reject: (err: Error) => void
  }> = []
  closed = false

  private constructor(port: number, host: string) {
    this.sock = connect({ port, host })
    this.sock.setNoDelay(true)
    this.sock.on('data', (chunk: Buffer) => this.onData(chunk))
    this.sock.on('close', () => {
      this.closed = true
      for (const w of this.waiters) w.reject(new Error('connection closed'))
      this.waiters = []
    })
    this.sock.on('error', () => {
      /* surfaced through waiter rejections / readTimeouts */
    })
  }

  static async connect(port: number, host = '127.0.0.1'): Promise<SmtpTestClient> {
    const client = new SmtpTestClient(port, host)
    await client.readReply(5_000) // greeting
    return client
  }

  private onData(chunk: Buffer): void {
    this.pending.push(chunk)
    this.drain()
  }

  private drain(): void {
    if (!this.waiters.length) return
    const text = Buffer.concat(this.pending).toString('utf8')
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i]!
      if (w.match(text)) {
        this.pending = []
        this.waiters.splice(i, 1)
        w.resolve(text)
        return
      }
    }
  }

  /** Resolve once buffered data contains a line starting with `code` + space (final line of a reply). */
  private readReply(timeoutMs: number, code?: number): Promise<SmtpReply> {
    return new Promise((resolve, reject) => {
      const match = (text: string): boolean => {
        const lines = text.split('\r\n')
        return lines.some((l) => (code === undefined ? /^\d{3}[ -]/.test(l) : l.startsWith(`${code} `)))
      }
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.match === match)
        if (idx >= 0) this.waiters.splice(idx, 1)
        reject(new Error(`smtp read timeout (waiting for ${code ?? 'reply'})`))
      }, timeoutMs)
      this.waiters.push({
        match,
        resolve: (text) => {
          clearTimeout(timer)
          const lines = text.split('\r\n').filter((l) => l.length > 0)
          const final = lines[lines.length - 1] ?? ''
          resolve({ code: Number(final.slice(0, 3)), text: final })
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      this.drain()
    })
  }

  async cmd(line: string, code = 250, timeoutMs = 5_000): Promise<SmtpReply> {
    this.sock.write(`${line}\r\n`)
    return this.readReply(timeoutMs, code)
  }

  /** Send DATA payload (already dot-stuffed) plus the terminating dot.
   *  The payload starts at the first header line; the blank line separating
   *  headers from the body is part of the payload itself. */
  async data(payload: string, code = 250, timeoutMs = 10_000): Promise<SmtpReply> {
    this.sock.write(`${payload}\r\n.\r\n`)
    return this.readReply(timeoutMs, code)
  }

  /** Raw send without waiting (used to observe protocol-level refusals). */
  write(line: string): void {
    this.sock.write(line)
  }

  /** Wait for any reply (any final code). */
  readAny(timeoutMs = 5_000): Promise<SmtpReply> {
    return this.readReply(timeoutMs)
  }

  quit(): void {
    try {
      this.sock.end('QUIT\r\n')
    } catch {
      /* already down */
    }
    this.sock.destroy()
  }
}

/** Build a single-line-per-CRLF message payload for DATA (no leading CR handling needed). */
export function lines(...parts: string[]): string {
  return parts.join('\r\n')
}
