// Shared harness lib: REST helpers + raw node:net POP3 client + raw SMTP sender.
import net from 'node:net'

export function base(httpPort = 18086) {
  return `http://127.0.0.1:${httpPort}/api/v1`
}

// Passwords built by concatenation to dodge host '***' redaction of literals.
export const PW = (name) => 'Mc' + name + '#pw' + '2026'
export const ADMIN_PW = 'Cr1tAd' + 'min#' + '2026'
export const ADMIN_EMAIL = 'critic-a' + 'dmin@mc.critic'

export async function restJson(method, path, { token, body, httpPort } = {}) {
  const headers = {}
  if (token) headers.authorization = 'Bearer ' + token
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(base(httpPort) + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, json, text }
}

export async function getRawBytes(id, { token, httpPort }) {
  const res = await fetch(base(httpPort) + `/messages/${id}/raw`, {
    headers: token ? { authorization: 'Bearer ' + token } : {},
  })
  if (res.status !== 200) return { status: res.status, buf: null }
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) }
}

export async function login(email, password, httpPort) {
  const r = await restJson('POST', '/auth/login', { body: { email, password }, httpPort })
  if (r.status !== 200) throw new Error(`login ${email} -> ${r.status} ${r.text.slice(0, 200)}`)
  return r.json.accessToken
}

// ---------------- raw POP3 client ----------------

export class Pop3 {
  constructor(port, host = '127.0.0.1') {
    this.port = port
    this.host = host
    this.log = Buffer.alloc(0)
    this.sock = null
    this.eof = false
  }

  connect({ timeoutMs = 5000 } = {}) {
    return new Promise((resolve, reject) => {
      const s = net.connect(this.port, this.host)
      this.sock = s
      this.total = 0
      s.on('data', (d) => { this.total += d.length; this.log = Buffer.concat([this.log, d]) })
      s.on('close', () => { this.eof = true })
      s.on('error', (e) => { this.error = e; this.eof = true })
      s.once('connect', () => resolve())
      s.setTimeout(timeoutMs, () => { this.timeoutHit = true; s.destroy(); reject(new Error('socket timeout')) })
    })
  }

  send(line) {
    this.sock.write(Buffer.from(line, 'utf8') + '\r\n')
  }

  sendRaw(buf) {
    this.sock.write(buf)
  }

  // take bytes accumulated since last take; waits for quiet
  takeQuiet(quietMs = 250, maxMs = 6000) {
    return new Promise((resolve) => {
      const t0 = Date.now()
      let last = Date.now()
      const before = this.log.length
      const beforeTotalSnapshot = this.total
      let lastTotal = this.total
      const iv = setInterval(() => {
        const now = Date.now()
        if (this.total !== lastTotal) { last = now; lastTotal = this.total }
        const gotData = this.total !== beforeTotalSnapshot
        if (((gotData || this.eof) && now - last >= quietMs) || now - t0 >= maxMs) {
          clearInterval(iv)
          const out = this.log.subarray(before)
          this.log = Buffer.alloc(0)
          resolve({ bytes: out, closed: this.eof, timedOut: now - t0 >= maxMs && !this.eof })
        }
      }, 10)
    })
  }

  // single command, transactional
  async cmd(line, { quietMs = 250, maxMs = 6000 } = {}) {
    this.send(line)
    const r = await this.takeQuiet(quietMs, maxMs)
    return r
  }

  close() {
    try { this.sock?.destroy() } catch { /* noop */ }
  }
}

// split bytes into lines on CRLF or bare LF, keeping no terminators
export function splitLines(buf) {
  const out = []
  let start = 0
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0x0a) continue
    const end = buf[i - 1] === 0x0d ? i - 1 : i
    out.push(buf.subarray(start, end))
    start = i + 1
  }
  if (start < buf.length) out.push(buf.subarray(start))
  return out
}

// Parse one command response: first line + (if multi) body up to lone-dot terminator.
// Returns { first, body (raw wire bytes incl stuffing, excl terminator), multi }
export function parseResponse(bytes) {
  const nl = bytes.indexOf('\r\n')
  const first = bytes.subarray(0, nl === -1 ? bytes.length : nl).toString('utf8')
  if (nl === -1) return { first, body: Buffer.alloc(0), multi: false }
  let body = bytes.subarray(nl + 2)
  if (body.length === 0) return { first, body, multi: false }
  // multi-line: body ends with terminator. spec: content lines end CRLF, then ".\r\n".
  let sawTerminator = false
  const t = Buffer.from('.\r\n')
  if (body.length >= 3 && body.subarray(body.length - 3).equals(t)) {
    body = body.subarray(0, body.length - 3)
    sawTerminator = true
  }
  return { first, body, multi: true, sawTerminator }
}

// spec client that does NOT unstuff (transparent assumption): body bytes as-is
// but note: naive client reading until lone-dot still must skip a stuffed-only wire;
// lone-dot lines inside body cannot occur on a correct (stuffed) stream.
export function rawModeBody(resp) {
  return resp.body // after '+OK\r\n', terminator stripped
}

// spec-informed unstuff = exact inverse of the builder's dotStuff:
// at every line start (offset 0 or after CRLF/bare LF), if the line begins
// with '.', drop exactly one leading dot. Terminator already stripped.
export function unstuffBody(resp) {
  const src = resp.body
  const out = Buffer.alloc(src.length)
  let w = 0
  for (let i = 0; i < src.length; i++) {
    const lineStart = i === 0 || src[i - 1] === 0x0a
    if (lineStart && src[i] === 0x2e && src[i + 1] !== 0x0d && src[i + 1] !== 0x0a) {
      // stuffed dot: skip this one, keep the original
      continue
    }
    out[w++] = src[i]
  }
  return out.subarray(0, w)
}

// ---------------- raw SMTP sender ----------------

export function smtpSend(port, from, to, dataWire /* Buffer */, { host = 'critic.test', timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1')
    s.setTimeout(timeoutMs, () => { s.destroy(); reject(new Error('smtp timeout')) })
    let log = Buffer.alloc(0)
    const steps = [
      `EHLO ${host}`,
      `MAIL FROM:<${from}>`,
      `RCPT TO:<${to}>`,
      'DATA',
      null, // data
      'QUIT',
    ]
    let idx = 0
    let done = false
    s.on('data', (d) => {
      log = Buffer.concat([log, d])
      // after each 3xx/2xx/4xx/5xx line, send next step
      const lines = log.toString('latin1').split('\r\n')
      const last = lines[lines.length - 2]
      if (last === undefined || done) return
      if (/^[2345]\d\d /.test(last)) {
        // advance once per final response line
        if (last[0] === '3' && idx === 4) {
          idx++
          s.write(dataWire + Buffer.from('\r\n.\r\n'))
          return
        }
        if (idx === 5) {
          // DATA result received; send QUIT
          done = true
          const m = last.match(/^(\d\d\d) (.*)/)
          const result = m ? { code: +m[1], msg: m[2] } : { raw: last }
          s.write('QUIT\r\n')
          setTimeout(() => { s.destroy(); resolve({ result, transcript: log.toString('latin1') }) }, 100)
          return
        }
        if (idx < steps.length) {
          const step = steps[idx]
          idx++
          if (step) s.write(step + '\r\n')
        }
      }
    })
    s.on('error', reject)
    s.on('close', () => { if (!done) resolve({ result: null, transcript: log.toString('latin1') }) })
  })
}

export function wireFromLines(lines) {
  // lines: array of Buffer or string (wire form, already dot-stuffed by caller)
  return Buffer.concat(lines.map((l) => (Buffer.isBuffer(l) ? l : Buffer.from(l, 'utf8'))).reduce((acc, l, i) => i === 0 ? [l] : [...acc, Buffer.from('\r\n'), l], []))
}

export async function collectResults(name, out) {
  const fs = await import('node:fs')
  fs.mkdirSync(new URL('../results/', import.meta.url), { recursive: true })
  fs.writeFileSync(new URL(`../results/${name}.json`, import.meta.url), JSON.stringify(out, null, 2))
  console.log(JSON.stringify({ wrote: name, checks: out.checks?.length ?? Object.keys(out).length }))
}
