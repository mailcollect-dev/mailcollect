// Phase 8: jobs live — retention maxCount=20 purge (rows + on-disk files),
// webhook delivery w/ HMAC verified independently, failing receiver retries,
// release replay -> new row + audit, forward 503 (no relay configured).
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { httpReq, smtpSend, writeResult, envelopeOk, DATA_DIR } from './lib.mjs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString(), checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(30), v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 200)) }
const walkData = (dir) => {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walkData(p))
    else out.push(p)
  }
  return out
}
const countData = () => walkData(DATA_DIR).filter((f) => !f.endsWith('.log') && !f.endsWith('.json') && !f.includes('mailcollect.db') && !f.includes('-wal') && !f.includes('-shm')).length

async function totalAll() {
  const r = await httpReq('GET', '/api/v1/messages?limit=1', { token: sess.accessToken })
  return r.json?.total
}
async function inject(subject) {
  const data = ['From: jobs@live.test', 'To: inbox@local.test', `Subject: ${subject}`, `Message-ID: <${subject}-${Date.now()}@live.test>`, 'Content-Type: text/plain', '', `jobs probe ${subject}`].join('\r\n')
  const res = await smtpSend({ data, size: Buffer.byteLength(data) })
  if (res.finalCode !== 250) throw new Error('inject failed ' + res.finalCode)
  const list = await httpReq('GET', `/api/v1/messages?subject=${subject}&limit=5`, { token: sess.accessToken })
  return list.json?.items?.[0]?.id
}

// ---------- retention ----------
const totalBefore = await totalAll()
const filesBefore = countData()
const patch = await httpReq('PATCH', '/api/v1/admin/settings', { body: { retention: { maxCount: 20 } }, token: sess.accessToken })
// wait for at least 2 ticks (JOBS_INTERVAL_MS=2000)
await new Promise((r) => setTimeout(r, 5200))
const totalAfter = await totalAll()
const filesAfter = countData()
// newest survivors vs oldest victims
const oldestGone = await httpReq('GET', '/api/v1/messages?subject=PAGE-fixture-01&limit=5', { token: sess.accessToken })
// release a replay later; newest msg still here:
add('retention_maxcount20', {
  pass: patch.status === 200 && JSON.stringify(patch.json?.retention) === JSON.stringify({ maxCount: 20 }) && totalBefore > 20 && totalAfter !== null && totalAfter <= 20 && oldestGone.json?.total === 0,
  totalBefore, totalAfter, oldestPageGone: oldestGone.json?.total === 0, patchStatus: patch.status,
})
add('retention_files_removed', { pass: filesAfter < filesBefore, filesBefore, filesAfter })

// ---------- webhook happy path with HMAC verification ----------
const SECRET = 'critic' + '-webhook-secret'
const received = []
const receiver = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const sig = String(req.headers['x-mailcollect-signature'] ?? '')
    const expect = crypto.createHmac('sha256', SECRET).update(body).digest('hex')
    received.push({ sigOk: sig === expect && sig.length === 64, body: body.toString('utf8').slice(0, 400), sig: sig.slice(0, 16), expect: expect.slice(0, 16) })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
})
await new Promise((r) => receiver.listen(18090, '127.0.0.1', r))
const hook = await httpReq('POST', '/api/v1/admin/webhooks', {
  body: { url: 'http://127.0.0.1:18090/hook', secret: SECRET, boundTarget: { kind: 'anonymous' }, attempts: 1 },
  token: sess.accessToken,
})
add('webhook_created', { pass: hook.status === 201 && hook.json?.hasSecret === true && hook.json?.secret === undefined, status: hook.status, leak: hook.json?.secret !== undefined })
const whId = hook.json?.id
const happyId = await inject('WH-HAPPY')
const t0 = Date.now()
while (received.length === 0 && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 250))
const pushLatencyMs = received.length ? Date.now() - t0 : null
let deliveries = await httpReq('GET', `/api/v1/admin/webhooks/${whId}/deliveries`, { token: sess.accessToken })
const okRows = (deliveries.json?.items ?? []).filter((d) => d.status === 'ok')
add('webhook_delivery_hmac', {
  pass: received.length >= 1 && received[0].sigOk && okRows.length >= 1,
  hits: received.length, latencyMs: pushLatencyMs, sigOk: received[0]?.sigOk,
  payloadHasEvent: received[0]?.body.includes('"event":"message_ingested"'), payloadHasId: received[0]?.body.includes(happyId ?? ''),
  deliveryRow: okRows[0] ? { status: okRows[0].status, code: okRows[0].statusCode, attempt: okRows[0].attempt } : null,
})

// ---------- failing receiver -> retry rows ----------
const hook2 = await httpReq('POST', '/api/v1/admin/webhooks', {
  body: { url: 'http://127.0.0.1:1/refused', boundTarget: { kind: 'anonymous' }, attempts: 3 },
  token: sess.accessToken,
})
await inject('WH-FAIL')
// attempts: 1s + 2s backoff -> up to ~8s for 3 rows
let failRows = []
const t1 = Date.now()
while (failRows.length < 3 && Date.now() - t1 < 20_000) {
  await new Promise((r) => setTimeout(r, 700))
  deliveries = await httpReq('GET', `/api/v1/admin/webhooks/${hook2.json?.id}/deliveries`, { token: sess.accessToken })
  failRows = (deliveries.json?.items ?? []).filter((d) => d.status === 'failed')
}
add('webhook_retry_rows', {
  pass: failRows.length === 3 && failRows.map((d) => d.attempt).sort().join(',') === '1,2,3' && failRows.every((d) => /ECONNREFUSED|refus/i.test(String(d.error))),
  rows: failRows.map((d) => ({ attempt: d.attempt, error: String(d.error).slice(0, 40) })),
})
// cleanup hooks (avoid deliveries during other phases)
await httpReq('DELETE', `/api/v1/admin/webhooks/${whId}`, { token: sess.accessToken })
await httpReq('DELETE', `/api/v1/admin/webhooks/${hook2.json?.id}`, { token: sess.accessToken })
receiver.close()

// ---------- release: replay creates new row + audit; forward -> 503 envelope ----------
const before = await httpReq('GET', '/api/v1/messages?subject=WH-HAPPY&limit=10', { token: sess.accessToken })
const rel = await httpReq('POST', `/api/v1/messages/${happyId}/release`, { body: { mode: 'replay' }, token: sess.accessToken })
await new Promise((r) => setTimeout(r, 1500))
const after = await httpReq('GET', '/api/v1/messages?subject=WH-HAPPY&limit=10', { token: sess.accessToken })
const ids = new Set((after.json?.items ?? []).map((m) => m.id))
const audit = await httpReq('GET', '/api/v1/admin/audit-log?limit=200', { token: sess.accessToken })
const relAudit = (audit.json?.items ?? []).filter((a) => a.action === 'message.release.replay')
add('release_replay_new_row', {
  pass: rel.status === 200 && rel.json?.ok === true && ids.size === (before.json?.total ?? 0) + 1 && relAudit.length >= 1 && relAudit.every((a) => a.actorUserId === sess.adminId),
  status: rel.status, before: before.json?.total, afterDistinct: ids.size, audit: relAudit.map((a) => ({ actor: a.actorUserId, target: a.targetId })),
})
const fwd = await httpReq('POST', `/api/v1/messages/${happyId}/release`, { body: { mode: 'forward', to: ['someone@else.test'] }, token: sess.accessToken })
add('release_forward_503_without_relay', {
  pass: fwd.status === 503 && envelopeOk(fwd.json) && fwd.json?.error?.code === 'UPSTREAM_UNAVAILABLE',
  status: fwd.status, code: fwd.json?.error?.code, envelopeStrict: envelopeOk(fwd.json),
})
// forward failure must also be audit-logged (route contract: audit on failure too)
const audit2 = await httpReq('GET', '/api/v1/admin/audit-log?limit=50', { token: sess.accessToken })
const failAudit = (audit2.json?.items ?? []).find((a) => a.action === 'message.release.forward' && a.detail?.failed === true)
add('release_failure_audited', { pass: !!failAudit, sample: failAudit ? { action: failAudit.action, detail: failAudit.detail } : null })

// metrics sanity
const met = await httpReq('GET', '/metrics')
const relMetric = met.text.split('\n').filter((l) => l.startsWith('mailcollect_releases'))
R.releaseMetricSample = relMetric.slice(0, 8)

const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('08-jobs-live.json', R)
