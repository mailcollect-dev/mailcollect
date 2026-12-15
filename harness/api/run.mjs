// API contract runner (ARCHITECTURE §8 harness/api). Plain node — every
// response is validated against the zod schemas imported from
// @mailcollect/shared (never redefined here). argv:
//   --base-url <url>   required (stub in mock mode, real backend in live mode)
//   --out <dir>        where api.json lands
//   [--perf]           10k-message perf budget probe (p95 list/search < 150ms)
//   [--admin-token t]  [--user-token t]
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  ErrorEnvelope, ListResult, MessageSummary, MessageDetail, Folder,
  MessageFilter, VisibilityRule, SessionResponse,
} from '@mailcollect/shared'

const argv = process.argv.slice(2)
const arg = (name, dflt) => {
  const eq = argv.find(a => a.startsWith(`--${name}=`))
  if (eq) return eq.slice(name.length + 3)
  const i = argv.indexOf(`--${name}`)
  if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
  return dflt
}
const BASE = (arg('base-url') ?? '').replace(/\/$/, '')
if (!BASE) { console.error('api runner: --base-url is required'); process.exit(2) }
const OUT = arg('out', '.')
const ADMIN_TOKEN = arg('admin-token', 'mc_fixture_admin')
const USER_TOKEN = arg('user-token', 'mc_fixture_user')
const PERF = argv.includes('--perf')

const results = []
async function check(name, fn) {
  try {
    await fn()
    results.push({ name, status: 'pass' })
    console.log(`  PASS  ${name}`)
  } catch (err) {
    results.push({ name, status: 'fail', error: String(err?.message ?? err) })
    console.log(`  FAIL  ${name}: ${err?.message ?? err}`)
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg) }

async function req(method, route, { token, body, raw } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${BASE}${route}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  if (raw) {
    const buf = Buffer.from(await res.arrayBuffer())
    return { res, buf, text: buf.toString('utf8') }
  }
  const ct = res.headers.get('content-type') ?? ''
  const text = await res.text()
  let json
  try { json = ct.includes('json') ? JSON.parse(text) : undefined } catch { json = undefined }
  return { res, json, text }
}
function expectEnvelope(r, httpStatus, code) {
  assert(r.res.status === httpStatus, `expected HTTP ${httpStatus}, got ${r.res.status}`)
  const parsed = ErrorEnvelope.safeParse(r.json)
  assert(parsed.success, `error body is not a valid ErrorEnvelope: ${JSON.stringify(r.json).slice(0, 200)}`)
  assert(r.json.error.code === code, `expected code ${code}, got ${r.json.error.code}`)
}
function expectOk(r, schema, label) {
  assert(r.res.status >= 200 && r.res.status < 300, `expected 2xx, got ${r.res.status} (${(r.text ?? '').slice(0, 160)})`)
  const parsed = schema.safeParse(r.json)
  if (!parsed.success) {
    throw new Error(`${label} violates shared contract: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`)
  }
  return parsed.data
}

let seededDetailId = null
let seededAttachment = null
let deletedId = null

async function main() {
  console.log(`api suite against ${BASE}${PERF ? ' (--perf)' : ''}`)

  // ---------- health ----------
  await check('GET /healthz unauthenticated 200 + ok', async () => {
    const r = await req('GET', '/healthz')
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(r.json?.ok === true, `body ${JSON.stringify(r.json)}`)
  })

  // ---------- auth matrix ----------
  await check('messages without token -> 401 AUTH_REQUIRED envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/messages'), 401, 'AUTH_REQUIRED')
  })
  await check('messages with bad token -> 401 AUTH_INVALID envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/messages', { token: 'mc_not_a_real_token' }), 401, 'AUTH_INVALID')
  })
  await check('messages with expired token -> 401 AUTH_TOKEN_EXPIRED envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/messages', { token: 'mc_fixture_expired' }), 401, 'AUTH_TOKEN_EXPIRED')
  })
  await check('user token can list messages', async () => {
    expectOk(await req('GET', '/api/v1/messages', { token: USER_TOKEN }), ListResult, 'ListResult')
  })
  await check('admin token can list messages', async () => {
    expectOk(await req('GET', '/api/v1/messages', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
  })
  await check('user token on admin route -> 403 FORBIDDEN envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/admin/rules', { token: USER_TOKEN }), 403, 'FORBIDDEN')
  })
  await check('admin token on admin rules -> VisibilityRule[]', async () => {
    const r = await req('GET', '/api/v1/admin/rules', { token: ADMIN_TOKEN })
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(Array.isArray(r.json), 'body must be an array')
    for (const rule of r.json) VisibilityRule.parse(rule)
  })
  await check('login happy path -> SessionResponse', async () => {
    const r = await req('POST', '/api/v1/auth/login', {
      body: { email: 'admin@mailcollect.test', password: 'fixture-admin-pass' },
    })
    const data = expectOk(r, SessionResponse, 'SessionResponse')
    assert(typeof data.accessToken === 'string' && data.accessToken.length > 0, 'empty accessToken')
  })
  await check('login wrong password -> 401 AUTH_INVALID envelope', async () => {
    expectEnvelope(await req('POST', '/api/v1/auth/login', {
      body: { email: 'admin@mailcollect.test', password: 'nope' },
    }), 401, 'AUTH_INVALID')
  })
  await check('login malformed body -> VALIDATION envelope', async () => {
    expectEnvelope(await req('POST', '/api/v1/auth/login', { body: { email: 'not-an-email' } }), 422, 'VALIDATION')
  })

  // ---------- list ----------
  let list
  await check('GET /messages -> ListResult with fixtures', async () => {
    list = expectOk(await req('GET', '/api/v1/messages', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    assert(list.total >= 20, `expected >=20 fixture messages, got ${list.total}`)
    assert(list.items.length > 0, 'no items')
  })
  await check('list limit=5 respected + cursor paging works', async () => {
    const r1 = expectOk(await req('GET', '/api/v1/messages?limit=5', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    assert(r1.items.length === 5, `expected 5 items, got ${r1.items.length}`)
    assert(r1.nextCursor, 'expected a nextCursor for a paged list')
    const r2 = expectOk(await req('GET', `/api/v1/messages?limit=5&cursor=${encodeURIComponent(r1.nextCursor)}`, { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    const overlap = r2.items.filter(s => r1.items.some(o => o.id === s.id))
    assert(overlap.length === 0, 'cursor page overlaps first page')
  })
  await check('list bad limit -> VALIDATION envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/messages?limit=0', { token: ADMIN_TOKEN }), 422, 'VALIDATION')
    expectEnvelope(await req('GET', '/api/v1/messages?limit=5000', { token: ADMIN_TOKEN }), 422, 'VALIDATION')
  })
  await check('list filter from= narrows results', async () => {
    const r = expectOk(await req('GET', '/api/v1/messages?from=ci%40mailcollect.test', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    assert(r.total >= 1, 'expected at least one CI fixture message')
    for (const s of r.items) MessageSummary.parse(s)
  })

  // ---------- detail / raw / attachments ----------
  await check('GET /messages/:id -> MessageDetail contract', async () => {
    seededDetailId = list.items[0].id
    const r = await req('GET', `/api/v1/messages/${seededDetailId}`, { token: ADMIN_TOKEN })
    expectOk(r, MessageDetail, 'MessageDetail')
  })
  await check('GET unknown message id -> 404 NOT_FOUND envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/messages/does_not_exist_42', { token: ADMIN_TOKEN }), 404, 'NOT_FOUND')
  })
  await check('GET /messages/:id/raw returns MIME-ish source', async () => {
    const r = await req('GET', `/api/v1/messages/${seededDetailId}/raw`, { token: ADMIN_TOKEN, raw: true })
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(/Subject:/i.test(r.text), 'raw source missing Subject header')
    assert(/Message-ID/i.test(r.text), 'raw source missing Message-ID header')
  })
  await check('attachment list + bytes download + unknown att 404', async () => {
    const withAtt = list.items.find(s => s.hasAttachments)
    assert(withAtt, 'no fixture message with attachments in first page')
    const d = expectOk(await req('GET', `/api/v1/messages/${withAtt.id}`, { token: ADMIN_TOKEN }), MessageDetail, 'MessageDetail')
    assert(d.attachments.length > 0, 'hasAttachments but empty attachments[]')
    seededAttachment = d.attachments[0]
    const r = await req('GET', `/api/v1/messages/${withAtt.id}/attachments/${seededAttachment.id}`, { token: ADMIN_TOKEN, raw: true })
    assert(r.res.status === 200, `download status ${r.res.status}`)
    assert(r.buf.byteLength === seededAttachment.size, `attachment size mismatch: contract says ${seededAttachment.size}, got ${r.buf.byteLength} bytes`)
    expectEnvelope(await req('GET', `/api/v1/messages/${withAtt.id}/attachments/att_nope`, { token: ADMIN_TOKEN }), 404, 'NOT_FOUND')
  })
  await check('unicode/RTL fixture subjects round-trip', async () => {
    const r = expectOk(await req('GET', '/api/v1/messages?limit=200', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    const subjects = r.items.map(s => s.subject).join('\n')
    for (const probe of ['🎉', 'تقرير', 'סקירת', 'ステージング', 'naïve']) {
      assert(subjects.includes(probe), `fixture subject probe missing: ${probe}`)
    }
  })
  await check('duplicate Message-ID pair stored separately', async () => {
    const r = expectOk(await req('GET', '/api/v1/messages?limit=200', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    const ids = []
    for (const s of r.items) ids.push((await req('GET', `/api/v1/messages/${s.id}`, { token: ADMIN_TOKEN })).json?.messageId)
    const dupCounts = {}
    for (const id of ids) if (id) dupCounts[id] = (dupCounts[id] ?? 0) + 1
    const dup = Object.entries(dupCounts).find(([, n]) => n >= 2)
    assert(dup, 'no duplicate Message-ID pair found in fixtures')
  })
  await check('threaded chain exposes In-Reply-To/References', async () => {
    const r = expectOk(await req('GET', '/api/v1/messages?limit=200', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    let seenReply = false
    let seenRefs = false
    for (const s of r.items) {
      const d = (await req('GET', `/api/v1/messages/${s.id}`, { token: ADMIN_TOKEN })).json
      MessageDetail.parse(d)
      if (d.inReplyTo) seenReply = true
      if (d.references.length) seenRefs = true
    }
    assert(seenReply && seenRefs, 'no threaded messages (inReplyTo/references) in fixtures')
  })

  // ---------- state / delete ----------
  await check('PATCH state marks read + returns updated MessageDetail', async () => {
    const r = await req('PATCH', `/api/v1/messages/${seededDetailId}/state`, { token: ADMIN_TOKEN, body: { read: true } })
    const d = expectOk(r, MessageDetail, 'MessageDetail')
    assert(d.read === true, 'state patch did not persist read=true')
  })
  await check('PATCH state malformed body -> VALIDATION envelope', async () => {
    expectEnvelope(await req('PATCH', `/api/v1/messages/${seededDetailId}/state`, { token: ADMIN_TOKEN, body: { read: 'yes-please' } }), 422, 'VALIDATION')
  })
  await check('DELETE soft-deletes for caller; GET then 404', async () => {
    deletedId = list.items[1].id
    const r = await req('DELETE', `/api/v1/messages/${deletedId}`, { token: ADMIN_TOKEN })
    assert(r.res.status === 204, `expected 204, got ${r.res.status}`)
    expectEnvelope(await req('GET', `/api/v1/messages/${deletedId}`, { token: ADMIN_TOKEN }), 404, 'NOT_FOUND')
  })
  await check('release requires admin; user token -> 403 envelope', async () => {
    expectEnvelope(await req('POST', `/api/v1/messages/${seededDetailId}/release`, { token: USER_TOKEN, body: { mode: 'replay' } }), 403, 'FORBIDDEN')
  })
  await check('release admin replay ok; malformed mode -> VALIDATION', async () => {
    const ok = await req('POST', `/api/v1/messages/${seededDetailId}/release`, { token: ADMIN_TOKEN, body: { mode: 'replay' } })
    assert(ok.res.status === 200, `release status ${ok.res.status}`)
    expectEnvelope(await req('POST', `/api/v1/messages/${seededDetailId}/release`, { token: ADMIN_TOKEN, body: { mode: 'teleport' } }), 422, 'VALIDATION')
  })

  // ---------- search / threads ----------
  await check('GET /search?q= -> ListResult', async () => {
    const r = expectOk(await req('GET', '/api/v1/search?q=fixture', { token: ADMIN_TOKEN }), ListResult, 'ListResult')
    assert(r.total >= 1, 'search found nothing for a term present in fixtures')
  })
  await check('GET /search without q -> VALIDATION envelope', async () => {
    expectEnvelope(await req('GET', '/api/v1/search', { token: ADMIN_TOKEN }), 422, 'VALIDATION')
  })
  await check('GET /threads groups threaded messages', async () => {
    const r = await req('GET', '/api/v1/threads', { token: ADMIN_TOKEN })
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(Array.isArray(r.json?.items), 'threads response must carry items[]')
    const big = r.json.items.find(t => Array.isArray(t.messages) && t.messages.length >= 3)
    assert(big, 'expected a thread with >=3 messages from the fixture chain')
  })

  // ---------- folders ----------
  let folderId = null
  await check('GET /folders -> Folder[] with system folders', async () => {
    const r = await req('GET', '/api/v1/folders', { token: ADMIN_TOKEN })
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(Array.isArray(r.json), 'must be an array')
    for (const f of r.json) Folder.parse(f)
    assert(r.json.some(f => f.system && f.name === 'Inbox'), 'missing system Inbox folder')
  })
  await check('POST /folders create -> Folder, appears in GET', async () => {
    const created = expectOk(await req('POST', '/api/v1/folders', { token: ADMIN_TOKEN, body: { name: 'Harness Label' } }), Folder, 'Folder')
    folderId = created.id
    const r = await req('GET', '/api/v1/folders', { token: ADMIN_TOKEN })
    assert(r.json.some(f => f.id === folderId), 'created folder missing from GET')
  })
  await check('PATCH folder rename; DELETE -> 204; system delete -> CONFLICT', async () => {
    const renamed = expectOk(await req('PATCH', `/api/v1/folders/${folderId}`, { token: ADMIN_TOKEN, body: { name: 'Harness Renamed' } }), Folder, 'Folder')
    assert(renamed.name === 'Harness Renamed', 'rename not persisted')
    const del = await req('DELETE', `/api/v1/folders/${folderId}`, { token: ADMIN_TOKEN })
    assert(del.res.status === 204, `delete status ${del.res.status}`)
    expectEnvelope(await req('DELETE', '/api/v1/folders/fx_folder_fx_admin_inbox', { token: ADMIN_TOKEN }), 409, 'CONFLICT')
  })
  await check('POST /folders name too long -> VALIDATION envelope', async () => {
    expectEnvelope(await req('POST', '/api/v1/folders', { token: ADMIN_TOKEN, body: { name: 'x'.repeat(101) } }), 422, 'VALIDATION')
  })

  // ---------- filters ----------
  let filterId = null
  await check('GET /filters -> MessageFilter[]', async () => {
    const r = await req('GET', '/api/v1/filters', { token: USER_TOKEN })
    assert(r.res.status === 200, `status ${r.res.status}`)
    for (const f of r.json) MessageFilter.parse(f)
  })
  await check('POST /filters create + list + patch + delete', async () => {
    const created = expectOk(await req('POST', '/api/v1/filters', {
      token: USER_TOKEN,
      body: { order: 3, stop: false, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Harness' }] }, actions: [{ type: 'star' }] },
    }), MessageFilter, 'MessageFilter')
    filterId = created.id
    const got = await req('GET', '/api/v1/filters', { token: USER_TOKEN })
    assert(got.json.some(f => f.id === filterId), 'created filter missing from GET')
    const patched = expectOk(await req('PATCH', `/api/v1/filters/${filterId}`, { token: USER_TOKEN, body: { stop: true } }), MessageFilter, 'MessageFilter')
    assert(patched.stop === true, 'stop flag not persisted')
    const del = await req('DELETE', `/api/v1/filters/${filterId}`, { token: USER_TOKEN })
    assert(del.res.status === 204, `delete status ${del.res.status}`)
  })
  await check('POST /filters malformed (empty actions) -> VALIDATION envelope', async () => {
    expectEnvelope(await req('POST', '/api/v1/filters', {
      token: USER_TOKEN,
      body: { order: 0, match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] }, actions: [] },
    }), 422, 'VALIDATION')
  })
  await check('POST /filters/run -> {applied:number}', async () => {
    const r = await req('POST', '/api/v1/filters/run', { token: USER_TOKEN })
    assert(r.res.status === 200, `status ${r.res.status}`)
    assert(Number.isInteger(r.json?.applied), `applied must be an integer: ${JSON.stringify(r.json)}`)
  })

  // ---------- admin rules CRUD ----------
  let ruleId = null
  await check('admin rules CRUD round-trip', async () => {
    const created = expectOk(await req('POST', '/api/v1/admin/rules', {
      token: ADMIN_TOKEN,
      body: { kind: 'deny', targets: [{ kind: 'anonymous' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'harness-probe' }] } },
    }), VisibilityRule, 'VisibilityRule')
    ruleId = created.id
    const patched = expectOk(await req('PATCH', `/api/v1/admin/rules/${ruleId}`, { token: ADMIN_TOKEN, body: { enabled: false } }), VisibilityRule, 'VisibilityRule')
    assert(patched.enabled === false, 'enabled flag not persisted')
    const del = await req('DELETE', `/api/v1/admin/rules/${ruleId}`, { token: ADMIN_TOKEN })
    assert(del.res.status === 204, `delete status ${del.res.status}`)
    expectEnvelope(await req('GET', `/api/v1/admin/rules/${ruleId}`, { token: ADMIN_TOKEN }), 404, 'NOT_FOUND')
  })
  await check('POST rule with no targets -> VALIDATION envelope', async () => {
    expectEnvelope(await req('POST', '/api/v1/admin/rules', {
      token: ADMIN_TOKEN,
      body: { kind: 'allow', targets: [], match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] } },
    }), 422, 'VALIDATION')
  })

  // ---------- perf budget (opt-in) ----------
  if (PERF) {
    await check('perf: seed 10000 messages', async () => {
      const r = await req('POST', '/api/v1/admin/seed-perf', { token: ADMIN_TOKEN, body: { count: 10000 } })
      assert(r.res.status === 200, `seed status ${r.res.status}`)
      assert(r.json?.seeded >= 10000, `seeded ${r.json?.seeded}`)
    })
    await check('perf: list/search p95 < 150ms with 10k+ messages', async () => {
      const samples = []
      for (let i = 0; i < 30; i++) {
        const route = i % 2 === 0
          ? `/api/v1/messages?limit=50&read=${['all', 'read', 'unread'][i % 3]}`
          : `/api/v1/search?q=${encodeURIComponent('capture ' + (i % 900))}`
        const t0 = performance.now()
        const r = await req('GET', route, { token: ADMIN_TOKEN })
        samples.push(performance.now() - t0)
        assert(r.res.status === 200, `route ${route} status ${r.res.status}`)
        ListResult.parse(r.json)
      }
      samples.sort((a, b) => a - b)
      const p95 = samples[Math.floor(samples.length * 0.95)]
      const total = (await req('GET', '/api/v1/messages?limit=1', { token: ADMIN_TOKEN })).json.total
      assert(total >= 10000, `store should hold >=10000 messages, has ${total}`)
      console.log(`        perf p95=${p95.toFixed(1)}ms max=${samples.at(-1).toFixed(1)}ms over ${samples.length} mixed requests`)
      assert(p95 < 150, `p95 ${p95.toFixed(1)}ms exceeds 150ms budget`)
    })
  }

  const failed = results.filter(r => r.status === 'fail')
  const summary = {
    suite: 'api',
    base: BASE,
    perf: PERF,
    brokenStub: arg('note-broken', null),
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, 'api.json'), JSON.stringify(summary, null, 2))
  console.log(`api suite: ${summary.passed}/${summary.total} passed -> ${path.join(OUT, 'api.json')}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(err => {
  console.error('api runner crashed:', err)
  try {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, 'api.json'), JSON.stringify({ suite: 'api', base: BASE, crashed: String(err), results }, null, 2))
  } catch { /* best effort */ }
  process.exit(1)
})
