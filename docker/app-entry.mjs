#!/usr/bin/env node
// App container entrypoint with optional TLS termination (Mailpit parity:
// "Web UI TLS via mounted cert + env vars").
//
//   plain mode (default, HTTPS_CERT/HTTPS_KEY unset):
//     runs the Nitro server (.output/server/index.mjs) on HOST:PORT — exactly
//     the previous CMD behavior.
//
//   TLS mode (HTTPS_CERT + HTTPS_KEY = PEM file paths):
//     Nitro listens on 127.0.0.1:APP_INTERNAL_PORT (default 3001). This
//     process terminates HTTPS on HOST:PORT, streams requests to Nitro with
//     X-Forwarded-Proto: https (+ the client IP in X-Forwarded-For so the
//     backend, with MC_TRUST_PROXY=1, keeps the real client IP first) and
//     tunnels WebSocket upgrades over raw TCP so /api/v1/ws keeps working.
//
// The cert mount example lives in docker-compose.yml; docs/DEPLOYMENT.md
// documents the env pair.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

const ENTRY = process.env.APP_ENTRY || '/app/.output/server/index.mjs'
const HOST = process.env.HOST || '0.0.0.0'
const PORT = Number(process.env.PORT || 3000)
const CERT_FILE = process.env.HTTPS_CERT || ''
const KEY_FILE = process.env.HTTPS_KEY || ''
const TLS_ON = Boolean(CERT_FILE && KEY_FILE)

function die(message) {
  console.error(`[app-entry] ${message}`)
  process.exit(1)
}

function runChild(env) {
  const child = spawn(process.execPath, [ENTRY], { stdio: 'inherit', env })
  const forward = (signal) => {
    try {
      child.kill(signal)
    } catch {
      /* already gone */
    }
  }
  process.on('SIGTERM', () => forward('SIGTERM'))
  process.on('SIGINT', () => forward('SIGINT'))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 0 : 1)))
}

if (!TLS_ON) {
  runChild(process.env)
} else {
  for (const [name, file] of [
    ['HTTPS_CERT', CERT_FILE],
    ['HTTPS_KEY', KEY_FILE],
  ]) {
    if (!existsSync(file)) die(`${name} file not found: ${file}`)
  }
  let cert
  let key
  try {
    cert = readFileSync(CERT_FILE)
    key = readFileSync(KEY_FILE)
  } catch (err) {
    die(`cannot read TLS materials: ${err instanceof Error ? err.message : String(err)}`)
  }
  const internalPort = Number(process.env.APP_INTERNAL_PORT || 3001)
  runChild({ ...process.env, HOST: '127.0.0.1', PORT: String(internalPort) })

  const server = https.createServer({ cert, key }, (req, res) => {
    const headers = { ...req.headers }
    headers['x-forwarded-proto'] = 'https'
    const remote = req.socket.remoteAddress || ''
    headers['x-forwarded-for'] = req.headers['x-forwarded-for']
      ? `${req.headers['x-forwarded-for']}, ${remote}`
      : remote
    headers.host = req.headers.host || `${HOST}:${PORT}`
    const upstream = http.request(
      { host: '127.0.0.1', port: internalPort, method: req.method, path: req.url, headers },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers)
        up.pipe(res)
      },
    )
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
      res.end('bad gateway: app server not reachable')
    })
    req.pipe(upstream)
  })

  // WebSocket (and any Upgrade) tunneling: replay the request line + raw
  // headers to the internal Nitro socket and pipe the TLS socket through.
  server.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(internalPort, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
      const raw = req.rawHeaders || []
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const name = raw[i]
        if (name.toLowerCase() === 'x-forwarded-proto') continue
        lines.push(`${name}: ${raw[i + 1]}`)
      }
      lines.push('X-Forwarded-Proto: https')
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
      if (head && head.length > 0) upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    socket.on('error', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
  })

  server.on('clientError', (_err, socket) => {
    try {
      socket.destroy()
    } catch {
      /* already closed */
    }
  })

  server.listen(PORT, HOST, () => {
    console.log(`[app-entry] HTTPS listening on https://${HOST}:${PORT} -> 127.0.0.1:${internalPort}`)
  })
}
