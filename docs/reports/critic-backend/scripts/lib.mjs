// mailcollect backend critic — shared helpers (REST + raw SMTP + envelope checks)
import http from 'node:http'
import net from 'node:net'

export const HOST = '127.0.0.1'
export const HTTP_PORT = 18081
export const SMTP_PORT = 11026
export const DATA_DIR = 'C:/Users/mauro/projects/mailcollect/.critic-be'

export function httpReq(method, path, opts = {}) {
  return new Promise((resolve) => {
    const headers = { ...(opts.headers ?? {}) }
    let body
    if (opts.raw !== undefined) {
      body = Buffer.isBuffer(opts.raw) ? opts.raw : Buffer.from(opts.raw)
      headers['content-type'] ??= 'application/json'
    } else if (opts.body !== undefined) {
      body = Buffer.from(JSON.stringify(opts.body))
      headers['content-type'] ??= 'application/json'
    }
    if (opts.token) headers['authorization'] = `Bearer ${opts.token}`
    if (opts.cookie) headers['cookie'] = opts.cookie
    const req = http.request(
      { host: HOST, port: HTTP_PORT, path, method, headers },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json
          try { json = JSON.parse(text) } catch { json = undefined }
          resolve({ status: res.statusCode, headers: res.headers, json, text })
        })
      },
    )
    req.on('error', (err) => resolve({ status: 0, error: String(err) }))
    req.setTimeout(30_000, () => req.destroy(new Error('http timeout')))
    if (body) req.write(body)
    req.end()
  })
}

/** Strict envelope check per ARCHITECTURE §3: { error: { code, message, details? } } */
export function envelopeOk(json) {
  if (!json || typeof json !== 'object') return false
  const top = Object.keys(json)
  if (top.length !== 1 || top[0] !== 'error') return false
  const e = json.error
  if (!e || typeof e !== 'object') return false
  const keys = Object.keys(e)
  if (!keys.includes('code') || !keys.includes('message')) return false
  if (!keys.every((k) => k === 'code' || k === 'message' || k === 'details')) return false
  if (typeof e.code !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(e.code)) return false
  if (typeof e.message !== 'string') return false
  return true
}

export function checkEnvelope(res, expectStatus, expectCode) {
  const ok =
    res.status === expectStatus &&
    envelopeOk(res.json) &&
    (expectCode === undefined || res.json?.error?.code === expectCode)
  return {
    pass: ok,
    status: res.status,
    code: res.json?.error?.code,
    envelopeStrict: envelopeOk(res.json),
    body: res.text?.slice(0, 300),
  }
}

// ---------------- raw SMTP client ----------------
class SmtpSock {
  constructor(sock) {
    this.sock = sock
    this.buf = ''
    this.lines = []
    sock.on('data', (d) => { this.buf += d.toString('latin1'); this.drain() })
    this.waiters = []
  }
  drain() {
    let idx
    while ((idx = this.buf.indexOf('\r\n')) >= 0) {
      this.lines.push(this.buf.slice(0, idx))
      this.buf = this.buf.slice(idx + 2)
      const w = this.waiters.shift()
      if (w) w()
    }
  }
  async readResponse(timeoutMs = 20_000) {
    const start = Date.now()
    for (;;) {
      // full response = single line "NNN ..." or multi-line ending with "NNN "
      for (let i = 0; i < this.lines.length; i++) {
        const l = this.lines[i]
        if (/^\d{3} /.test(l)) {
          const text = this.lines.splice(0, i + 1).join('\n')
          const code = Number(text.slice(0, 3))
          return { code, text }
        }
      }
      if (Date.now() - start > timeoutMs) return { code: 0, text: 'TIMEOUT' }
      await new Promise((res) => {
        const w = () => res()
        this.waiters.push(w)
        setTimeout(res, 100) // poll fallback
      })
    }
  }
  async cmd(line, timeoutMs) {
    this.sock.write(line + '\r\n')
    return this.readResponse(timeoutMs)
  }
  writeRaw(s) { this.sock.write(s) }
  close() { try { this.sock.destroy() } catch {} }
}

export function smtpConnect(port = SMTP_PORT, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: HOST, port }, async () => {
      const s = new SmtpSock(sock)
      const greeting = await s.readResponse(timeoutMs)
      resolve({ s, greeting })
    })
    sock.on('error', (err) => reject(err))
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error('smtp socket timeout')))
  })
}

/** Full dialog: EHLO, optional SIZE in MAIL FROM, RCPTs, DATA with dot-stuffed body.
 *  Returns { responses: {ehlo,mail,rcpt,data}, finalCode } and never throws. */
export async function smtpSend({ from = 'probe@critic.test', rcpt = ['inbox@local.test'], size, data, mailExtra }) {
  const out = { responses: {} }
  let s
  try {
    const c = await smtpConnect()
    s = c.s
    out.greeting = c.greeting.code
    out.responses.ehlo = await s.cmd('EHLO critic', 10_000)
    const mailCmd = size !== undefined
      ? `MAIL FROM:<${from}> SIZE=${size}${mailExtra ? ' ' + mailExtra : ''}`
      : `MAIL FROM:<${from}>`
    out.responses.mail = await s.cmd(mailCmd, 10_000)
    if (out.responses.mail.code !== 250) { s.close(); out.finalCode = out.responses.mail.code; return out }
    out.responses.rcpts = []
    for (const r of rcpt) {
      const res = await s.cmd(`RCPT TO:<${r}>`, 10_000)
      out.responses.rcpts.push(res)
      if (res.code >= 400) {
        // keep going a bit to see the crossing point for the 101-recipient case
        if (res.code === 452) { s.cmd('QUIT'); s.close(); out.finalCode = 452; return out }
      }
    }
    out.responses.data = await s.cmd('DATA', 10_000)
    if (out.responses.data.code !== 354) { s.cmd('QUIT'); s.close(); out.finalCode = out.responses.data.code; return out }
    // dot-stuff the body
    const stuffed = data
      .split('\r\n')
      .map((l) => (l.startsWith('.') ? '.' + l : l))
      .join('\r\n')
    s.writeRaw(stuffed + '\r\n.\r\n')
    out.responses.final = await s.readResponse(30_000)
    out.finalCode = out.responses.final?.code ?? 0
    s.cmd('QUIT', 3_000).catch(() => {})
    setTimeout(() => s.close(), 300)
    return out
  } catch (err) {
    out.error = String(err)
    if (s) s.close()
    return out
  }
}

// ---------------- results writer ----------------
import fs from 'node:fs'
export function writeResult(name, obj) {
  fs.writeFileSync(`C:/Users/mauro/projects/mailcollect/docs/reports/critic-backend/${name}`, JSON.stringify(obj, null, 2))
  console.log(`wrote ${name}`)
}
