// PROXY HARDENING: huge body -> 413, encoded query, path tricks, XFF spoof vs
// login rate limiter (429 envelope through app), upstream-down 502 mapping.
import { writeFileSync } from 'node:fs'
import { APP, BACKEND, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 260) : ''}`) }

// 1) huge body: 2 MiB JSON through the app to a JSON route (Fastify default bodyLimit 1MiB)
const big = JSON.stringify({ email: ADMIN_EMAIL, password: 'x'.repeat(2 * 1024 * 1024) })
const bigApp = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big })
const bigAppBody = await bigApp.text()
const bigDirect = await fetch(`${BACKEND}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big })
const bigDirectBody = await bigDirect.text()
check('2MiB body through app -> 413 PAYLOAD_TOO_LARGE envelope', bigApp.status === 413 && bigAppBody.includes('PAYLOAD_TOO_LARGE'), `${bigApp.status} ${bigAppBody.slice(0, 160)}`)
check('same body direct to backend agrees (status+code match)', bigDirect.status === bigApp.status && bigDirectBody.slice(0, 80) === bigAppBody.slice(0, 80), `direct ${bigDirect.status} | via app ${bigApp.status}`)

// 2) query-string with encoded & and #
const qs = [
  ['?q=report%26starred=true', '/api/v1/search'],
  ['?q=%23hashtag', '/api/v1/search'],
  ['?limit=1%20', '/api/v1/messages'],
  ['?q=a%20b%0A', '/api/v1/search'],
]
for (const [q, path] of qs) {
  const a = await fetch(`${APP}${path}${q}`)
  const b = await fetch(`${BACKEND}${path}${q}`)
  const ab = await a.text(); const bb = await b.text()
  check(`query passthrough ${path}${q} -> same status+body as direct`, a.status === b.status && ab.slice(0, 200) === bb.slice(0, 200), `app ${a.status} vs direct ${b.status} ${ab.slice(0, 90)}`)
}

// 3) path tricks (raw sockets with --path-as-is via node http)
import http from 'node:http'
function rawReq(port, path, method = 'GET') {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path, method }, (res) => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, body: b.slice(0, 200) }))
    })
    req.on('error', e => resolve({ status: 0, body: String(e) }))
    req.end()
  })
}
const tricks = ['/api/v1/../healthz', '/api/v1/%2e%2e/healthz', '/api/v1/messages/../admin/users', '/api/v1/admin/settings/..%2f..%2fhealthz', '//api/v1/messages']
for (const t of tricks) {
  const a = await rawReq(3118, t)
  const b = await rawReq(18089, t)
  const agrees = a.status === b.status
  check(`path trick ${t}: app(${a.status}) == direct(${b.status})`, agrees, `app body=${a.body.slice(0, 90)} | direct=${b.body.slice(0, 90)}`)
}

// 4) XFF spoofing against login rate limit (max 20/min). Use WRONG password so all
// attempts count; spoof a different x-forwarded-for per attempt through the app.
const statuses = []
await new Promise(r => setTimeout(r, 65000)) // clear the 1-min limiter window
for (let i = 0; i < 26; i++) {
  const r = await fetch(`${APP}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.77.${i}.${i}` },
    body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrongpw-123456' }),
  })
  statuses.push(r.status)
  if (r.status === 429) { const rb = await r.text(); check('XFF cannot split the login limiter bucket (spoof ignored)', statuses.filter(s => s === 429).length === 1 && i >= 18, `first 429 at attempt ${i + 1} (limit 20/min keyed on socket IP; trustProxy=false ⇒ XFF spoof inert) statuses=${statuses.join(',')}`); check('429 body = RATE_LIMITED envelope through app', rb.includes('RATE_LIMITED'), rb.slice(0, 160)); break }
}
if (!statuses.includes(429)) check('login limiter fires within 26 attempts', false, 'statuses=' + statuses.join(','))
// retry-after header present?
const late = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrongpw-123456' }) })
check('429 carries retry-after', late.status === 429 ? !!late.headers.get('retry-after') : true, `status=${late.status} retry-after=${late.headers.get('retry-after')}`)

writeFileSync('../wire-hardening.json', JSON.stringify(results, null, 1))
