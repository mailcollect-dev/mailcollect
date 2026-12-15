// Critic contract check part 2 — fresh-instance flow: setup wizard, then corrected checks.
import { SessionResponse, MessageSummary, VisibilityRule, ConditionGroup } from 'file:///C:/Users/mauro/projects/mailcollect/shared/src/index.ts'

const BASE = 'http://localhost:3100/api/v1'
const results = []
const ok = (name, pass, detail = '') => results.push({ name, pass, detail: String(detail).slice(0, 300) })
let COOKIE = ''
async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(COOKIE ? { cookie: COOKIE } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const sc = res.headers.getSetCookie?.() ?? []
  if (sc.length) COOKIE = sc.map(c => c.split(';')[0]).join('; ')
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}
const env = (j) => j?.data?.error ?? j?.error ?? null

// ---- setup wizard ----
{
  const st = await req('GET', '/setup/status')
  ok('fresh instance needsSetup=true', st.json?.needsSetup === true, JSON.stringify(st.json))
  const ca = await req('POST', '/setup/create-admin', { email: 'admin@critic.dev', password: 'CriticPass123', name: 'Critic Admin' })
  const sv = SessionResponse.safeParse(ca.json)
  ok('create-admin SessionResponse schema', sv.success, JSON.stringify(ca.json)?.slice(0, 160))
  const again = await req('POST', '/setup/create-admin', { email: 'x@critic.dev', password: 'CriticPass123' })
  ok('setup wizard disabled after admin exists', again.status === 409 && env(again.json)?.code === 'CONFLICT', `${again.status} ${env(again.json)?.code}`)
  const st2 = await req('GET', '/setup/status')
  ok('needsSetup false after create', st2.json?.needsSetup === false, JSON.stringify(st2.json))
  const lg = await req('POST', '/auth/login', { email: 'admin@critic.dev', password: 'CriticPass123' })
  ok('login new admin', lg.status === 200 && !!lg.json?.accessToken, lg.status)
}

// ---- search sanity (msg_013 Payment back after reseed) ----
{
  const s = await req('GET', '/search?q=Payment')
  ok('/search?q=Payment hits', s.status === 200 && (s.json?.total ?? 0) > 0, `total=${s.json?.total}`)
  const s2 = await req('GET', '/search?q=café')
  ok('/search unicode subject hit', s2.json?.total > 0, `total=${s2.json?.total}`)
  const body = await req('GET', '/search?q=invoice')
  ok('/search body/snippet match', body.json?.total > 0, `total=${body.json?.total}`)
}

// ---- visibility: seeded allow-all toggle via app settings schema ----
{
  const t0 = (await req('GET', '/messages?limit=1')).json?.total
  const p = await req('PATCH', '/admin/settings', { seededAllowAllActive: false })
  const t1 = (await req('GET', '/messages?limit=1')).json?.total
  const p2 = await req('PATCH', '/admin/settings', { seededAllowAllActive: true })
  const t2 = (await req('GET', '/messages?limit=1')).json?.total
  ok('settings toggle seed allow-all changes anon visibility (query-time)', p.status === 200 && t1 < t0 && t2 === t0, `${t0} -> ${t1} -> ${t2}`)
  // shared payload silently ignored (deviation confirmation):
  const ps = await req('PATCH', '/admin/settings', { anonymousVisibility: 'restricted' })
  const t3 = (await req('GET', '/messages?limit=1')).json?.total
  ok('shared AdminSettingsPatch payload accepted-and-noop (deviation)', ps.status === 200 && t3 === t0, `${ps.status} total=${t3}`)
}

// ---- deny rule with real subject ----
{
  const before = await req('GET', '/messages?query=Payment')
  const nr = await req('POST', '/admin/rules', {
    kind: 'deny', targets: [{ kind: 'anonymous' }], enabled: true,
    match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] },
  })
  const after = await req('GET', '/messages?query=Payment')
  const hid = before.json?.items?.find(m => /^Payment/.test(m.subject))
  let det = 'n/a'
  if (hid) {
    const a = await req('GET', `/messages/${hid.id}`)
    det = `anon=${a.status}(${env(a.json)?.code})`
    await req('PATCH', `/admin/rules/${nr.json?.id}`, { enabled: false })
    const b = await req('GET', `/messages/${hid.id}`)
    det += ` disabled->${b.status}`
    await req('PATCH', `/admin/rules/${nr.json?.id}`, { enabled: true })
    const c = await req('GET', `/messages/${hid.id}`)
    det += ` re-enabled->${c.status}(${env(c.json)?.code})`
    await req('DELETE', `/admin/rules/${nr.json?.id}`)
  }
  const detOk = /(403|404)/.test(det) && det.includes('RULE_DENY') || /anon=40[34]/.test(det)
  ok('deny rule (regex op) hides from anon at query time', (before.json?.total ?? 0) > 0 && (after.json?.total ?? 0) === (before.json?.total ?? 0) - 1 && detOk, `${before.json?.total}->${after.json?.total} ${det}`)
  const adm = await req('GET', '/admin/rules')
  const rv = VisibilityRule.array().safeParse(adm.json)
  ok('rules list validates VisibilityRule[] for admin', rv.success, `n=${adm.json?.length}`)
}

// ---- webhooks (app schema: boundTarget string "rule:<id>") ----
{
  const seedRule = (await req('GET', '/admin/rules')).json?.find(r => r.id === 'rule_seed_allow_all')
  ok('seed rule exists', !!seedRule)
  const wh = await req('POST', '/admin/webhooks', { url: 'http://127.0.0.1:4099/hook', boundTarget: 'rule:rule_seed_allow_all', secret: 'criticsecret', enabled: true })
  const wid = wh.json?.id
  ok('create webhook (app schema)', wh.status === 200 && !!wid, JSON.stringify(wh.json)?.slice(0, 160))
  const wbad = await req('POST', '/admin/webhooks', { url: 'ftp://127.0.0.1/x', boundTarget: 'rule:rule_seed_allow_all' })
  ok('webhook non-http url rejected', wbad.status >= 400, `${wbad.status} ${env(wbad.json)?.code}`)
  const whShared = await req('POST', '/admin/webhooks', { url: 'http://127.0.0.1:4099/hook', boundTarget: { kind: 'rule', ruleId: 'rule_seed_allow_all' }, attempts: 3 })
  ok('shared WebhookCreateRequest payload accepted (contract parity)', whShared.status === 200, `${whShared.status} ${env(whShared.json)?.message ?? ''}`)
  const ing = await req('POST', '/ingest/simulate')
  await new Promise(r => setTimeout(r, 1500))
  const dl = await req('GET', `/admin/webhooks/${wid}/deliveries`)
  const arr = dl.json?.items ?? dl.json
  ok('deliveries logged after ingest', dl.status === 200 && Array.isArray(arr) && arr.length > 0, `n=${arr?.length} first=${JSON.stringify(arr?.[0])?.slice(0, 200)}`)
  await req('DELETE', `/admin/webhooks/${wid}`)
  if (whShared.json?.id) await req('DELETE', `/admin/webhooks/${whShared.json.id}`)
}

// ---- filters as a real user (anon cannot own filters) ----
{
  const cu = await req('POST', '/admin/users', { email: 'critic-u@acme.dev', password: 'criticpass1', name: 'Critic U', role: 'admin' })
  ok('create user (role required — deviation from shared UserCreateRequest)', cu.status === 200 && !!cu.json?.id, `${cu.status} id=${cu.json?.id}`)
  const cuShared = await req('POST', '/admin/users', { email: 'critic-v@acme.dev', password: 'criticpass1' })
  ok('shared UserCreateRequest payload (no role) rejected (deviation)', cuShared.status >= 400, `${cuShared.status} ${env(cuShared.json)?.message}`)
  const u = await req('POST', '/auth/login', { email: 'critic-u@acme.dev', password: 'criticpass1' })
  const savedCookie = COOKIE
  const cg = { logic: 'ALL', conditions: [{ field: { kind: 'header', name: 'X-Category' }, op: 'equals', value: 'billing' }, { field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] }
  const f1 = await req('POST', '/filters', { order: 0, stop: false, match: cg, actions: [{ type: 'star' }] })
  ok('create filter as user w/ header+regex condition', f1.status === 200 && !!f1.json?.id, `${f1.status} ${JSON.stringify(f1.json ?? env(f1.json))?.slice(0, 140)}`)
  const f2 = await req('POST', '/filters', { order: 1, stop: false, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] }, actions: [{ type: 'markRead' }, { type: 'moveTo', folderIds: [] }] })
  const fid2 = f2.json?.id
  const run = await req('POST', '/filters/run')
  const starred = await req('GET', '/messages?starred=true')
  const read = await req('GET', '/messages?read=read&limit=200')
  const pay = (await req('GET', '/messages?query=Payment')).json?.items?.[0]
  ok('retroactive run: markRead applied to Payment msg', (read.json?.items ?? []).some(m => m.id === pay?.id), `applied=${run.json?.applied} readTotal=${read.json?.total}`)
  await req('DELETE', `/filters/${f1.json?.id}`)
  await req('DELETE', `/filters/${fid2}`)
  COOKIE = savedCookie
  // user folder CRUD incl. system protection as real user
  const fs = await req('GET', '/folders')
  const arr = fs.json?.items ?? fs.json
  const sys = (arr ?? []).filter(f => f.system)
  COOKIE = savedCookie
  ok('system folders Inbox/Starred/Archive present for user', sys.length >= 3, JSON.stringify(sys.map(f => f.name)))
}

// ---- anon cannot own filters (design decision note) ----
{
  const saved = COOKIE; COOKIE = ''
  const fa = await req('POST', '/filters', { order: 0, match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'x' }] }, actions: [{ type: 'star' }] })
  ok('NOTE: anon cannot own filters (design choice)', fa.status === 401, `${fa.status} ${env(fa.json)?.message}`)
  COOKIE = saved
}

// ---- api token routes ----
{
  const tk = await req('GET', '/me/tokens')
  ok('API tokens self-service route exists (spec: user settings page)', tk.status < 404 && !String(tk.json?.message ?? '').includes('Cannot find'), `${tk.status}`)
}

// ---- audit reflects wizard ----
{
  const al = await req('GET', '/admin/audit-log')
  const arr = al.json?.items ?? al.json
  ok('audit log has setup + settings + webhook entries', arr.some(e => e.action === 'auth.setup-admin') && arr.some(e => e.action === 'webhook.create'), `n=${arr?.length} actions=${[...new Set(arr.map(e => e.action))].join(',')}`)
}

const fails = results.filter(r => !r.pass)
console.log(JSON.stringify({ total: results.length, pass: results.length - fails.length, fail: fails.length, results }, null, 1))
