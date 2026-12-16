// Contract suite v2 — corrected request shapes; strict top-level ErrorEnvelope check.
const BASE = 'http://localhost:3107/api/v1'
const ERROR_CODES = ['AUTH_REQUIRED','AUTH_INVALID','AUTH_TOKEN_EXPIRED','FORBIDDEN','NOT_FOUND','CONFLICT','VALIDATION','RATE_LIMITED','RULE_DENY','INTERNAL','UPSTREAM_UNAVAILABLE']
const results = []
let jar = ''
async function req(method, path, { body, cookie = jar, headers = {} } = {}) {
  const h = { ...headers }
  if (cookie) h.cookie = cookie
  if (body !== undefined) h['content-type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined })
  const setc = res.headers.getSetCookie?.() ?? []
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch {}
  return { status: res.status, json, text, setc }
}
function captureCookie(setc) {
  for (const c of setc) { const kv = (c.match(/^([^;]+)/) ?? [])[1]; if (!kv) continue
    const name = kv.split('=')[0]
    jar = jar.split(/;\s*/).filter(p => p.split('=')[0] !== name).filter(Boolean).concat(kv.includes('=') && kv.split('=')[1] ? kv : []).join('; ') }
}
// STRICT: top-level { error: { code, message } } per ARCHITECTURE §3
function strictEnvelope(r) {
  const e = r.json?.error
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { ok: false, wire: r.text.slice(0, 160) }
  if (!ERROR_CODES.includes(e.code) || typeof e.message !== 'string') return { ok: false, wire: r.text.slice(0, 160) }
  const extra = Object.keys(r.json).filter(k => k !== 'error')
  if (extra.length) return { ok: false, wire: 'extra top-level keys: ' + extra.join(',') }
  return { ok: true }
}
async function check(name, fn) {
  try { const { pass, detail } = await fn()
    results.push({ name, pass: !!pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`)
  } catch (e) { results.push({ name, pass: false, detail: 'exception: ' + e.message }); console.log(`FAIL  ${name}  exception: ${e.message}`) }
}

await check('anon /messages zero-config', async () => {
  const r = await req('GET', '/messages', { cookie: '' })
  return { pass: r.status === 200 && (r.json?.items?.length ?? 0) > 0, detail: `status=${r.status} items=${r.json?.items?.length}` }
})
await check('login admin -> cookie; /auth/me admin', async () => {
  jar = ''
  const r = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' }, cookie: '' })
  captureCookie(r.setc)
  const me = await req('GET', '/auth/me')
  return { pass: r.status === 200 && me.json?.user?.role === 'admin', detail: `login=${r.status} me=${me.json?.user?.email}/${me.json?.user?.role}` }
})
let plaintext = ''
await check('tokens: create once / list no plaintext / delete', async () => {
  const c = await req('POST', '/auth/tokens', { body: { label: 'critic2' } })
  plaintext = c.json?.token ?? ''
  const id = c.json?.info?.id
  const l = await req('GET', '/auth/tokens')
  const items = l.json?.items ?? l.json ?? []
  const leak = JSON.stringify(items).includes(plaintext)
  const d = await req('DELETE', `/auth/tokens/${id}`)
  const l2 = await req('GET', '/auth/tokens')
  const gone = !(l2.json?.items ?? l2.json ?? []).some(t => t.id === id)
  return { pass: c.status === 200 && /^mc_/.test(plaintext) && !leak && d.status === 200 && gone, detail: `create=${c.status} leaked=${leak} deleted_gone=${gone}` }
})
await check('refresh rotation: OLD cookie no longer admin', async () => {
  jar = ''
  const login = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' }, cookie: '' })
  captureCookie(login.setc)
  const oldCookie = jar
  const ref = await req('POST', '/auth/refresh')
  captureCookie(ref.setc)
  const oldMe = await req('GET', '/auth/me', { cookie: oldCookie })
  const newMe = await req('GET', '/auth/me')
  const oldStillAdmin = oldMe.json?.user?.role === 'admin' && oldMe.json?.user?.email === 'admin@mailcollect.dev'
  return { pass: !oldStillAdmin && newMe.json?.user?.role === 'admin', detail: `old -> ${oldMe.status} user=${oldMe.json?.user?.email ?? 'err:' + oldMe.json?.error?.code} (admin=${oldStillAdmin}); new=${newMe.status}` }
})
await check('GET /messages/unknown -> 404', async () => {
  const r = await req('GET', '/messages/msg_does_not_exist')
  const env = strictEnvelope(r)
  return { pass: r.status === 404 && r.json?.data?.error?.code === 'NOT_FOUND' || env.ok, detail: `status=${r.status} strictEnvelope=${env.ok} wire=${env.ok ? '' : env.wire}` }
})
await check('login bad password -> 401 AUTH_INVALID (strict envelope?)', async () => {
  const r = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'x' }, cookie: '' })
  const env = strictEnvelope(r)
  return { pass: r.status === 401 && (r.json?.data?.error?.code === 'AUTH_INVALID' || env.ok), detail: `status=${r.status} strictEnvelope=${env.ok} wire=${env.ok ? '' : env.wire}` }
})
await check('malformed body -> 422 VALIDATION (strict envelope?)', async () => {
  const r = await req('POST', '/auth/login', { body: { email: 123 }, cookie: '' })
  const env = strictEnvelope(r)
  return { pass: (r.status === 400 || r.status === 422) && (r.json?.data?.error?.code === 'VALIDATION' || env.ok), detail: `status=${r.status} strictEnvelope=${env.ok}` }
})
await check('anon -> /admin/users -> 403 FORBIDDEN (strict envelope?)', async () => {
  const r = await req('GET', '/admin/users', { cookie: '' })
  const env = strictEnvelope(r)
  return { pass: r.status === 403 && (r.json?.data?.error?.code === 'FORBIDDEN' || env.ok), detail: `status=${r.status} strictEnvelope=${env.ok}` }
})
await check('ErrorEnvelope STRICT top-level (arch §3) — expected {error:{code,message}}', async () => {
  const r = await req('GET', '/messages/msg_does_not_exist')
  const env = strictEnvelope(r)
  return { pass: env.ok, detail: env.ok ? 'top-level envelope' : `NON-CONFORMANT wire: ${env.wire}` }
})
await check('rule_seed_allow_all off -> anon empty; on -> restored', async () => {
  const p = await req('PATCH', '/admin/rules/rule_seed_allow_all', { body: { enabled: false } })
  const off = await req('GET', '/messages', { cookie: '' })
  await req('PATCH', '/admin/rules/rule_seed_allow_all', { body: { enabled: true } })
  const on = await req('GET', '/messages', { cookie: '' })
  return { pass: p.status === 200 && (off.json?.items?.length ?? -1) === 0 && (on.json?.items?.length ?? 0) > 0, detail: `off_items=${off.json?.items?.length} restored_items=${on.json?.items?.length}` }
})
await check('DELETE system Inbox -> 4xx with code', async () => {
  const fs = await req('GET', '/folders')
  const inbox = (fs.json?.items ?? fs.json).find(f => f.name === 'Inbox')
  const r = await req('DELETE', `/folders/${inbox.id}`)
  return { pass: r.status >= 400 && (r.json?.data?.error?.code === 'VALIDATION' || strictEnvelope(r).ok), detail: `status=${r.status} code=${r.json?.data?.error?.code ?? r.json?.error?.code}` }
})
await check('filters: create(moveTo) + run retroactive moves', async () => {
  const fs = await req('GET', '/folders')
  const archive = (fs.json?.items ?? fs.json).find(f => f.name === 'Archive')
  const before = (await req('GET', `/messages?folder=${archive.id}`)).json?.items?.length
  const f = await req('POST', '/filters', { body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Invoice' }] }, actions: [{ type: 'moveTo', folderIds: [archive.id] }] } })
  const run = await req('POST', '/filters/run', { body: {} })
  const after = (await req('GET', `/messages?folder=${archive.id}`)).json?.items?.length
  if (f.json?.id) await req('DELETE', `/filters/${f.json.id}`)
  return { pass: f.status === 200 && run.status === 200 && run.json?.applied > 0 && after > before, detail: `filter=${f.status} applied=${run.json?.applied} archiveCount ${before}->${after}` }
})
await check('/search q matches BODY-only word', async () => {
  const list = await req('GET', '/messages', { cookie: '' })
  let word = '', msgId = ''
  for (const it of list.json?.items ?? []) {
    const full = await req('GET', `/messages/${it.id}`, { cookie: '' })
    const bodyWords = [...new Set(((full.json?.textBody ?? '') + ' ' + (full.json?.htmlBody ?? '')).match(/[A-Za-z][A-Za-z0-9_-]{6,}/g) ?? [])]
    const haystack = (full.json?.subject ?? '') + ' ' + (full.json?.from ?? '') + ' ' + (full.json?.snippet ?? '') + ' ' + (full.json?.to ?? []).join(' ')
    const uniq = bodyWords.find(w => !haystack.toLowerCase().includes(w.toLowerCase()) && !/stripe|gmail|acme|dev|com/.test(w))
    if (uniq) { word = uniq; msgId = it.id; break }
    if (!word) { word = bodyWords[0]; msgId = it.id }
  }
  const s = await req('GET', `/search?q=${encodeURIComponent(word)}`, { cookie: '' })
  const hit = (s.json?.items ?? []).some(h => h.id === msgId)
  return { pass: s.status === 200 && hit, detail: `word="${word}" msg=${msgId} hits=${s.json?.items?.length} hitIncludesSource=${hit}` }
})
await check('logout clears session (me -> anon/401)', async () => {
  const lo = await req('POST', '/auth/logout')
  captureCookie(lo.setc)
  const me = await req('GET', '/auth/me')
  const admin = me.json?.user?.email === 'admin@mailcollect.dev'
  return { pass: lo.status === 200 && !admin, detail: `logout=${lo.status} me=${me.status} user=${me.json?.user?.email} adminAfterLogout=${admin}` }
})
await check('audit-log after admin actions', async () => {
  jar = ''
  const login = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' }, cookie: '' })
  captureCookie(login.setc)
  const a = await req('GET', '/admin/audit-log')
  const items = a.json?.items ?? a.json ?? []
  return { pass: a.status === 200 && items.length > 0 && items.some(i => i.action === 'auth.login'), detail: `status=${a.status} entries=${items.length} hasLogin=${items.some(i => i.action === 'auth.login')}` }
})

import { writeFileSync } from 'node:fs'
const passCount = results.filter(r => r.pass).length
writeFileSync(new URL('./contract2-results.json', import.meta.url), JSON.stringify({ pass: passCount, fail: results.length - passCount, results }, null, 2))
console.log(`\nTOTAL: ${passCount}/${results.length} PASS`)
