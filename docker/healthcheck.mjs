#!/usr/bin/env node
// Container healthcheck: GET /healthz over HTTPS when HTTPS_CERT/HTTPS_KEY
// are set (self-signed certificates are accepted), else plain HTTP.
import http from 'node:http'
import https from 'node:https'

const port = Number(process.env.PORT || 3000)
const tls = Boolean(process.env.HTTPS_CERT && process.env.HTTPS_KEY)
const mod = tls ? https : http
const req = mod.get(
  {
    host: '127.0.0.1',
    port,
    path: '/healthz',
    timeout: 4000,
    ...(tls ? { rejectUnauthorized: false } : {}),
  },
  (res) => {
    res.resume()
    process.exit(res.statusCode === 200 ? 0 : 1)
  },
)
req.on('timeout', () => {
  req.destroy()
  process.exit(1)
})
req.on('error', () => process.exit(1))
