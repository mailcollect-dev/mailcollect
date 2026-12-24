// Minimal raw-socket IMAP test client: line/literal-aware response reader used
// by the imap suite (mirrors pop3's Pop3TestClient; zero dependencies).
import { connect, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'

export interface RespEntry {
  line?: string
  literal?: Buffer
}

export interface CommandResponse {
  entries: RespEntry[]
  lines: string[]
  literals: Buffer[]
  status: 'OK' | 'NO' | 'BAD' | ''
  tagged: string
  /** Response text after the status word (e.g. "OK [READ-WRITE] SELECT completed" → "[READ-WRITE] SELECT completed") */
  detail: string
}

export class ImapTestClient {
  private socket!: Socket
  private buf: Buffer = Buffer.alloc(0)
  private waiter: (() => void) | null = null
  private closed = false
  greeting = ''

  static async connect(port: number, host = '127.0.0.1'): Promise<ImapTestClient> {
    const c = new ImapTestClient()
    await c.open(port, host)
    return c
  }

  private open(port: number, host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = connect(port, host)
      this.socket = sock
      sock.on('data', (d: Buffer) => {
        this.buf = Buffer.concat([this.buf, d])
        this.wake()
      })
      sock.on('close', () => {
        this.closed = true
        this.wake()
      })
      sock.on('error', () => {
        this.closed = true
        this.wake()
      })
      sock.once('connect', () => {
        void this.rawLine().then(
          (line) => {
            this.greeting = line
            resolve()
          },
          (err) => reject(err),
        )
      })
    })
  }

  private wake(): void {
    const w = this.waiter
    this.waiter = null
    w?.()
  }

  private async waitMore(): Promise<void> {
    if (this.closed) throw new Error('connection closed')
    await new Promise<void>((res) => {
      this.waiter = res
    })
  }

  async rawLine(timeoutMs = 5000): Promise<string> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const idx = this.buf.indexOf(0x0a)
      if (idx !== -1) {
        let line = this.buf.subarray(0, idx)
        this.buf = this.buf.subarray(idx + 1)
        if (line.length > 0 && line[line.length - 1] === 0x0d) line = line.subarray(0, line.length - 1)
        return line.toString('utf8')
      }
      if (Date.now() > deadline) throw new Error(`timeout waiting for line (buffered: ${this.buf.toString('utf8').slice(0, 200)})`)
      await Promise.race([
        this.waitMore(),
        new Promise<void>((res) => setTimeout(res, Math.max(1, deadline - Date.now()))),
      ])
    }
  }

  async readBytes(n: number, timeoutMs = 5000): Promise<Buffer> {
    const deadline = Date.now() + timeoutMs
    while (this.buf.length < n) {
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${n} bytes (have ${this.buf.length})`)
      if (this.closed) throw new Error('connection closed mid-literal')
      await Promise.race([
        this.waitMore(),
        new Promise<void>((res) => setTimeout(res, Math.max(1, deadline - Date.now()))),
      ])
    }
    const out = Buffer.from(this.buf.subarray(0, n))
    this.buf = this.buf.subarray(n)
    return out
  }

  write(text: string | Buffer): void {
    this.socket.write(text)
  }

  async readResponse(tag: string): Promise<CommandResponse> {
    const entries: RespEntry[] = []
    for (;;) {
      const line = await this.rawLine()
      const m = /\{(\d+)\}$/.exec(line)
      if (m) {
        entries.push({ line })
        const data = await this.readBytes(Number(m[1]))
        entries.push({ literal: data })
        continue
      }
      if (line.startsWith(`${tag} `)) {
        const rest = line.slice(tag.length + 1)
        const status = (rest.split(' ')[0] ?? '') as CommandResponse['status']
        const detail = rest.slice(status.length).trim()
        entries.push({ line })
        return {
          entries,
          lines: entries.filter((e) => e.line !== undefined).map((e) => e.line as string),
          literals: entries.filter((e) => e.literal !== undefined).map((e) => e.literal as Buffer),
          status,
          tagged: line,
          detail,
        }
      }
      entries.push({ line })
    }
  }

  async cmd(tag: string, text: string, timeoutMs = 5000): Promise<CommandResponse> {
    this.write(`${tag} ${text}\r\n`)
    return this.readWithTimeout(tag, timeoutMs)
  }

  private async readWithTimeout(tag: string, timeoutMs: number): Promise<CommandResponse> {
    const deadline = Date.now() + timeoutMs
    try {
      return await this.readResponse(tag)
    } catch (err) {
      if (Date.now() >= deadline) throw new Error(`${String(err)} (command tag ${tag})`)
      throw err
    }
  }

  /** Expect a `+ ...` continuation line from the server. */
  async expectContinue(timeoutMs = 5000): Promise<string> {
    const line = await this.rawLine(timeoutMs)
    if (!line.startsWith('+')) throw new Error(`expected continuation, got: ${line}`)
    return line
  }

  /** Send a command with a trailing synchronizing literal. */
  async cmdWithLiteral(tag: string, head: string, literal: Buffer | string): Promise<CommandResponse> {
    const data = typeof literal === 'string' ? Buffer.from(literal, 'utf8') : literal
    this.write(`${tag} ${head} {${data.length}}\r\n`)
    await this.expectContinue()
    this.write(data)
    this.write('\r\n')
    return this.readResponse(tag)
  }

  async login(user: string, pass: string, tag = 'L1'): Promise<CommandResponse> {
    const r = await this.cmd(tag, `LOGIN ${quote(user)} ${quote(pass)}`)
    if (r.status !== 'OK') throw new Error(`login failed: ${r.tagged}`)
    return r
  }

  async idleStart(tag: string): Promise<string> {
    this.write(`${tag} IDLE\r\n`)
    return this.expectContinue()
  }

  /** Upgrade the existing plaintext socket with a client-side TLS handshake (STARTTLS). */
  async upgradeTls(servername = 'localhost'): Promise<void> {
    const plain = this.socket
    plain.removeAllListeners('data')
    plain.removeAllListeners('close')
    plain.removeAllListeners('error')
    this.buf = Buffer.alloc(0)
    const secured: TLSSocket = tlsConnect({ socket: plain, servername, rejectUnauthorized: false })
    await new Promise<void>((resolve, reject) => {
      secured.once('secureConnect', () => resolve())
      secured.once('error', reject)
    })
    secured.on('data', (d: Buffer) => {
      this.buf = Buffer.concat([this.buf, d])
      this.wake()
    })
    secured.on('close', () => {
      this.closed = true
      this.wake()
    })
    secured.on('error', () => {
      this.closed = true
      this.wake()
    })
    this.socket = secured as unknown as Socket
  }

  async idleDone(tag: string): Promise<CommandResponse> {
    this.write('DONE\r\n')
    return this.readResponse(tag)
  }

  close(): void {
    try {
      this.socket.end()
    } catch {
      // ignore
    }
  }
}

export function quote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}
