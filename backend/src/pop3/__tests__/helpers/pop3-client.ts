// Tiny raw-POP3 client over node:net — no new deps (task brief), mirrors the
// smtp test helper. Drives exact command sequences and returns the full
// reply, keeping multi-line payloads as raw Buffers so byte-exactness
// (RETR vs FileStore raw) is assertable without encoding loss.
import { connect, type Socket } from 'node:net'

export interface Pop3Reply {
  ok: boolean
  /** '+OK ...' / '-ERR ...' first response line. */
  firstLine: string
  /** Bytes between the +OK line and <CRLF>.<CRLF> (multi-line replies only). */
  payload: Buffer
  /** Payload split on CRLF (trailing empty line dropped); single-line replies get [firstLine]. */
  lines: string[]
}

export class Pop3TestClient {
  private sock: Socket
  private buf = Buffer.alloc(0)
  closed = false

  private constructor(port: number, host: string) {
    this.sock = connect({ port, host })
    this.sock.setNoDelay(true)
    this.sock.on('data', (chunk: Buffer) => {
      this.buf = Buffer.concat([this.buf, chunk])
    })
    this.sock.on('close', () => {
      this.closed = true
    })
    this.sock.on('error', () => {
      /* surfaced through read timeouts / waitForClose */
    })
  }

  static async connect(port: number, host = '127.0.0.1'): Promise<Pop3TestClient> {
    const client = new Pop3TestClient(port, host)
    await client.readReply(false, 5_000) // greeting
    return client
  }

  /** Raw CRLF-terminated send without waiting. */
  write(line: string): void {
    this.sock.write(`${line}\r\n`)
  }

  cmd(line: string, timeoutMs = 5_000): Promise<Pop3Reply> {
    this.write(line)
    return this.readReply(false, timeoutMs)
  }

  cmdMulti(line: string, timeoutMs = 5_000): Promise<Pop3Reply> {
    this.write(line)
    return this.readReply(true, timeoutMs)
  }

  /** Wait for any single-line reply without sending anything first. */
  readAny(timeoutMs = 5_000): Promise<Pop3Reply> {
    return this.readReply(false, timeoutMs)
  }

  /** Login via USER/PASS; throws if either step fails. */
  async login(user: string, password: string): Promise<Pop3Reply> {
    const u = await this.cmd(`USER ${user}`)
    if (!u.ok) throw new Error(`pop3 USER failed: ${u.firstLine}`)
    const p = await this.cmd(`PASS ${password}`)
    if (!p.ok) throw new Error(`pop3 PASS failed: ${p.firstLine}`)
    return p
  }

  waitForClose(timeoutMs = 5_000): Promise<void> {
    if (this.closed) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.sock.off('close', onClose)
        reject(new Error('pop3 close timeout'))
      }, timeoutMs)
      const onClose = (): void => {
        clearTimeout(timer)
        resolve()
      }
      this.sock.once('close', onClose)
    })
  }

  quit(): void {
    try {
      this.sock.end('QUIT\r\n')
    } catch {
      /* already down */
    }
    this.sock.destroy()
  }

  destroy(): void {
    this.sock.destroy()
  }

  // ---------------- reply scanner ----------------

  private findLineEnd(from: number): { contentEnd: number; next: number } | null {
    const nl = this.buf.indexOf(0x0a, from)
    if (nl === -1) return null
    const contentEnd = nl > from && this.buf[nl - 1] === 0x0d ? nl - 1 : nl
    return { contentEnd, next: nl + 1 }
  }

  private scan(multiline: boolean): Pop3Reply | null {
    const first = this.findLineEnd(0)
    if (!first) return null
    const firstLine = this.buf.subarray(0, first.contentEnd).toString('utf8')
    const ok = firstLine.startsWith('+OK')
    if (!ok || !multiline) {
      this.buf = this.buf.subarray(first.next)
      return { ok, firstLine, payload: Buffer.alloc(0), lines: [firstLine] }
    }
    let i = first.next
    for (;;) {
      const le = this.findLineEnd(i)
      if (!le) return null
      if (le.contentEnd - i === 1 && this.buf[i] === 0x2e) {
        // the terminating dot line: everything before it is the payload
        const payload = this.buf.subarray(first.next, i)
        this.buf = this.buf.subarray(le.next)
        const text = payload.toString('utf8')
        let lines: string[] = []
        if (text.length > 0) {
          lines = text.split('\r\n')
          if (lines[lines.length - 1] === '') lines.pop()
        }
        return { ok, firstLine, payload, lines }
      }
      i = le.next
    }
  }

  private readReply(multiline: boolean, timeoutMs: number): Promise<Pop3Reply> {
    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer)
        this.sock.off('data', onData)
        this.sock.off('close', onClose)
      }
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error(`pop3 read timeout (multiline=${multiline})`))
      }, timeoutMs)
      const onData = (): void => {
        const reply = this.scan(multiline)
        if (reply) {
          cleanup()
          resolve(reply)
        }
      }
      const onClose = (): void => {
        cleanup()
        reject(new Error('pop3 connection closed mid-reply'))
      }
      this.sock.on('data', onData)
      this.sock.on('close', onClose)
      onData() // scan bytes already buffered
    })
  }
}
