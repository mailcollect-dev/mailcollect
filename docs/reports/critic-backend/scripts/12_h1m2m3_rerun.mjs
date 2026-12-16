// Re-run after fix commit c5a3c37: H1 (429 envelope + Retry-After), M2 (JWT
// scrubbed from logs; query-token auth still functional), M3 (bogus cursor
// -> VALIDATION at /messages and /threads; issued cursors still work).
import fs from 'node:fs'
import { httpReq, envelopeOk, writeResult } from './lib.mjs'
import WebSocket from 'file:///C:/Users/mauro/projects/mailcollect/node_modules/.pnpm/ws@8.23.2/node_modules/ws/wrapper.mjs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString(), commit: 'c5a3c37', checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(30), v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 220)) }

// let the login timeWindow fully roll over first
await new Promise((r) => setTimeout(r, 61_000))

// ---------------- H1: hammer login 30x ----------------
const codes = []
let first429 = null
for (let i = 0; i < 30; i++) {
  const res = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'attacker@x.test', password: 'nope' + i } })
  codes.push(res.status)
  if (res.status === 429 && !first429) {
    first429 = { i, envelope: envelopeOk(res.json), code: res.json?.error?.code, retryAfter: res.headers['retry-after'], body: res.text.slice(0, 160) }
  }
}
const n401 = codes.filter((c) => c === 401).length
const n429 = codes.filter((c) => c === 429).length
add('H1_429_envelope', {
  pass: n429 > 0 && first429?.envelope === true && first429?.code === 'RATE_LIMITED' && n401 === 20,
  n401, n429, first429,
})
add('H1_retry_after_header', { pass: first429?.retryAfter !== undefined && /^\d+$/.test(String(first429.retryAfter)), retryAfter: first429?.retryAfter })
// scoped: other routes unaffected while login is locked out
const msg = await httpReq('GET', '/api/v1/messages?limit=1', { token: sess.accessToken })
const hz = await httpReq('GET', '/healthz')
add('H1_scope_intact', { pass: msg.status === 200 && hz.json?.ok === true, msg: msg.status, healthz: hz.status })
// retry-after should actually unlock later (sample: read value, sleep value+1 if small? keep proof cheap: assert ttl sane)
add('H1_retry_after_sane', { pass: Number(first429?.retryAfter) > 0 && Number(first429?.retryAfter) <= 60, value: Number(first429?.retryAfter) })

// ---------------- M2: query-token auth still works, logs scrubbed ----------------
const qAuth = await httpReq('GET', `/api/v1/messages?limit=1&access_token=${encodeURIComponent(sess.accessToken)}`)
add('M2_query_auth_still_works', { pass: qAuth.status === 200, status: qAuth.status })
// WS connect with ?access_token=
const wsEvents = []
await new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:18081/api/v1/ws?access_token=${encodeURIComponent(sess.accessToken)}`)
  ws.on('message', (m) => { try { wsEvents.push(JSON.parse(m.toString())) } catch {} })
  ws.on('error', () => resolve())
  setTimeout(() => { ws.close(); resolve() }, 1200)
})
await new Promise((r) => setTimeout(r, 500))
const log = fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/server.log', 'utf8')
const leaked = (log.match(/eyJ[A-Za-z0-9_-]{20,}/g) ?? []).length
const scrubbed = log.includes('access_token=***')
add('M2_no_jwt_in_logs', { pass: leaked === 0 && scrubbed, jwtHits: leaked, scrubMarkerSeen: scrubbed, wsHello: wsEvents[0]?.type })

// ---------------- M3: bogus cursors ----------------
const bad1 = await httpReq('GET', '/api/v1/messages?limit=5&cursor=' + encodeURIComponent('bogus!!'), { token: sess.accessToken })
add('M3_messages_bogus_cursor', { pass: bad1.status === 400 && envelopeOk(bad1.json) && bad1.json?.error?.code === 'VALIDATION', status: bad1.status, code: bad1.json?.error?.code })
const bad2 = await httpReq('GET', '/api/v1/threads?cursor=' + encodeURIComponent('zzz!!'), { token: sess.accessToken })
add('M3_threads_bogus_cursor', { pass: bad2.status === 400 && envelopeOk(bad2.json) && bad2.json?.error?.code === 'VALIDATION', status: bad2.status, code: bad2.json?.error?.code })
// issued cursors must still page normally
const p1 = await httpReq('GET', '/api/v1/messages?limit=5', { token: sess.accessToken })
const p2 = p1.json?.nextCursor
  ? await httpReq('GET', `/api/v1/messages?limit=5&cursor=${encodeURIComponent(p1.json.nextCursor)}`, { token: sess.accessToken })
  : { status: 0, json: { items: [] } }
const overlap = (p2.json?.items ?? []).some((m) => (p1.json?.items ?? []).some((x) => x.id === m.id))
add('M3_issued_cursor_ok', { pass: p2.status === 200 && (p2.json?.items?.length ?? 0) > 0 && !overlap, status: p2.status, overlap })
// edge: empty cursor string
const emptyCur = await httpReq('GET', '/api/v1/messages?limit=5&cursor=', { token: sess.accessToken })
R.emptyCursorBehavior = { status: emptyCur.status, code: emptyCur.json?.error?.code }

R.codeSequence = codes
const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('12-h1m2m3-rerun.json', R)
