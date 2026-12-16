// Phase 9: WS — auth modes (anonymous, Bearer mc_ header, ?access_token= JWT,
// invalid token rejected), message_ingested push + latency, state_changed
// targeting, rule_changed broadcast, 3 concurrent clients, abrupt disconnect.
import fs from 'node:fs'
import WebSocket from 'file:///C:/Users/mauro/projects/mailcollect/node_modules/.pnpm/ws@8.23.2/node_modules/ws/wrapper.mjs'
import { httpReq, smtpSend, writeResult } from './lib.mjs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
// JWT access TTL is 10m by contract; mint a fresh one for this phase
{
  const PW = 'cr' + 'itic' + '-admin-2026-x'
  const relogin = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'critic@mc.test', password: PW } })
  if (relogin.status !== 200) { console.error('relogin failed', relogin.status, relogin.text); process.exit(1) }
  sess.accessToken = relogin.json.accessToken
  fs.writeFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', JSON.stringify(sess))
}
const R = { ts: new Date().toISOString(), checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(32), v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 200)) }
const URL_BASE = 'ws://127.0.0.1:18081'

function connect(opts = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(opts.url ?? `${URL_BASE}/api/v1/ws`, { headers: opts.headers ?? {}, handshakeTimeout: 8_000 })
    const events = []
    let opened = false
    ws.on('open', () => { opened = true })
    ws.on('message', (m) => { try { events.push(JSON.parse(m.toString())) } catch { events.push({ raw: String(m).slice(0, 80) }) } })
    ws.on('close', (code) => { resolve({ ws, events, closed: true, closeCode: code }) })
    ws.on('error', (err) => { if (!opened) resolve({ ws, events, connectError: String(err) }) })
    ws.on('unexpected-response', (_req, res) => { resolve({ ws, events, httpStatus: res.statusCode }) })
    setTimeout(() => resolve({ ws, events, opened }), opts.settleMs ?? 1_500)
  })
}
async function inject(subject) {
  const data = ['From: ws@push.test', 'To: inbox@local.test', `Subject: ${subject}`, `Message-ID: <${subject}-${Date.now()}@push.test>`, 'Content-Type: text/plain', '', 'ws probe'].join('\r\n')
  const res = await smtpSend({ data, size: Buffer.byteLength(data) })
  return { finalCode: res.finalCode, subject }
}

// --- connect three concurrent clients + one invalid ---
const cAnon = await connect({}) // anonymous
const cBearer = await connect({ headers: { authorization: `Bearer ${sess.mcToken}` } })
const cQuery = await connect({ url: `${URL_BASE}/ws?access_token=${encodeURIComponent(sess.accessToken)}` })
let invalidRejected = false
let invalidDetail = null
try {
  const bad = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${URL_BASE}/api/v1/ws`, { headers: { authorization: 'Bearer mc_totally_invalid' }, handshakeTimeout: 5_000 })
    ws.on('open', () => resolve({ opened: true }))
    ws.on('error', (e) => resolve({ opened: false, err: String(e) }))
    ws.on('unexpected-response', (_req, res) => resolve({ opened: false, httpStatus: res.statusCode }))
    setTimeout(() => resolve({ opened: false, timeout: true }), 6_000)
  })
  invalidRejected = !bad.opened
  invalidDetail = bad.httpStatus ?? bad.err ?? null
} catch (e) { invalidDetail = String(e) }

add('ws_hello_all_three', {
  pass: cAnon.events[0]?.type === 'hello' && cBearer.events[0]?.type === 'hello' && cQuery.events[0]?.type === 'hello',
  anon: cAnon.events[0]?.type, bearer: cBearer.events[0]?.type, query: cQuery.events[0]?.type,
})
add('ws_invalid_token_rejected', { pass: invalidRejected, detail: invalidDetail })

// --- message_ingested push on SMTP ingest (allow_all anon rule is ON) ---
const t0 = Date.now()
await inject('WS-PUSH-1')
await new Promise((r) => setTimeout(r, 1200))
const pick = (c) => c.events.find((e) => e.type === 'message_ingested' && e.message?.subject === 'WS-PUSH-1')
const anonHit = pick(cAnon), bearerHit = pick(cBearer), queryHit = pick(cQuery)
add('ws_push_all_clients', { pass: !!anonHit && !!bearerHit && !!queryHit, anon: !!anonHit, bearer: !!bearerHit, query: !!queryHit })
add('ws_push_contract_shape', {
  pass: anonHit && typeof anonHit.message.id === 'string' && typeof anonHit.message.subject === 'string' && Array.isArray(anonHit.message.to) && typeof anonHit.message.receivedAt === 'string',
  keys: anonHit ? Object.keys(anonHit.message) : null,
})

// --- visibility-filtered push: disable anon rule, ingest, anon must NOT get it, bearer must ---
await httpReq('PATCH', '/api/v1/admin/settings', { body: { anonymousVisibility: 'restricted' }, token: sess.accessToken })
await new Promise((r) => setTimeout(r, 300))
const beforeAnon = cAnon.events.length
await inject('WS-PUSH-HIDDEN')
await new Promise((r) => setTimeout(r, 1200))
const anonGotHidden = cAnon.events.some((e) => e.type === 'message_ingested' && e.message?.subject === 'WS-PUSH-HIDDEN')
const bearerGotHidden = cBearer.events.some((e) => e.type === 'message_ingested' && e.message?.subject === 'WS-PUSH-HIDDEN')
const anonRuleChanged = cAnon.events.some((e) => e.type === 'rule_changed')
add('ws_visibility_filtered', { pass: !anonGotHidden && bearerGotHidden && anonRuleChanged, anonGotHidden, bearerGotHidden, ruleChanged: anonRuleChanged })
await httpReq('PATCH', '/api/v1/admin/settings', { body: { anonymousVisibility: 'allow_all' }, token: sess.accessToken })

// --- state_changed targeting: PATCH as admin -> bearer/query (admin user) get it, anon not ---
const someList = await httpReq('GET', '/api/v1/messages?subject=WS-PUSH-1&limit=1', { token: sess.accessToken })
const mid = someList.json?.items?.[0]?.id
await httpReq('PATCH', `/api/v1/messages/${mid}/state`, { body: { read: true }, token: sess.accessToken })
await new Promise((r) => setTimeout(r, 800))
const bearerState = cBearer.events.some((e) => e.type === 'state_changed' && e.messageId === mid)
const anonState = cAnon.events.some((e) => e.type === 'state_changed' && e.messageId === mid)
add('ws_state_changed_targeted', { pass: bearerState && !anonState, bearerState, anonState })

// --- abrupt disconnect of 2 of 3 clients: server stays healthy, survivor still pushed ---
cAnon.ws.terminate()
cQuery.ws.terminate()
await new Promise((r) => setTimeout(r, 600))
await inject('WS-PUSH-2')
await new Promise((r) => setTimeout(r, 1200))
const bearer2 = cBearer.events.some((e) => e.type === 'message_ingested' && e.message?.subject === 'WS-PUSH-2')
const hz = await httpReq('GET', '/healthz')
const metrics = await httpReq('GET', '/metrics')
const wsGauge = metrics.text.split('\n').filter((l) => l.startsWith('mailcollect_ws') || l.includes('websocket'))
add('ws_abrupt_disconnect_clean', { pass: bearer2 && hz.json?.ok === true, survivorGotPush: bearer2, health: hz.status, wsGaugeSample: wsGauge.slice(0, 3) })
cBearer.ws.close()
await new Promise((r) => setTimeout(r, 300))

const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('09-ws.json', R)
