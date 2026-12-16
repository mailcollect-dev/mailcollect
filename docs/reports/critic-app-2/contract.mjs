// Contract verification vs prod mock API (critic round 2). Read-only on app code.
// Usage: node contract.mjs  -> prints PASS/FAIL table, writes contract-results.json
const BASE = 'http://localhost:3107/api/v1'
const ERROR_CODES = ['AUTH_REQUIRED','AUTH_INVALID','AUTH_TOKEN_EXPIRED','FORBIDDEN','NOT_FOUND','CONFLICT','VALIDATION','RATE_LIMITED','RULE_DENY','INTERNAL','UPSTREAM_UNAVAILABLE']

const results = []
let jar = '' // cookie header
async function req(method, path, { body, cookie = jar, headers = {} } = {}) {
  const h = { ...headers }
  if (cookie) h.cookie = cookie
  if (body !== undefined) h['content-type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined })
  const setc = res.headers.getSetCookie?.() ?? []
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: res.status, json, text, setc }
}
function captureCookie(setc) {
  for (const c of setc) { const m = c.match(/^([^;]+)/); if (m) { const kv = m[1]; const name = kv.split('=')[0]
    jar = jar.split(/;\s*/).filter(p => p.split('=')[0] !== name).filter(Boolean).concat(kv).join('; ') } }
}
function envelopeOk(r) {
  if (!r.json?.error) return false
  const e = r.json.error
  return ERROR_CODES.includes(e.code) && typeof e.message === 'string' && r.text !== undefined && !/"stack"|"statusCode"|"url"\s*:/.test(r.text)
}
async function check(name, fn) {
  try { const { pass, detail } = await fn()
    results.push({ name, pass: !!pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ?? ''}`)
  } catch (e) { results.push({ name, pass: false, detail: 'exception: ' + e.message }); console.log(`FAIL  ${name}  exception: ${e.message}`) }
}

// --- 1. anon zero-config inbox ---
await check('anon /messages zero-config', async () => {
  const r = await req('GET', '/messages', { cookie: '' })
  return { pass: r.status === 200 && Array.isArray(r.json?.items) && r.json.items.length > 0, detail: `status=${r.status} items=${r.json?.items?.length}` }
})
await check('anon /auth/setup-status 200', async () => {
  const r = await req('GET', '/auth/setup-status', { cookie: '' })
  return { pass: r.status === 200 && typeof r.json === 'object', detail: `status=${r.status} body=${JSON.stringify(r.json).slice(0,120)}` }
})

// --- 2. login / auth ---
await check('login bad password -> 401 AUTH_INVALID envelope', async () => {
  const r = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'wrong' }, cookie: '' })
  return { pass: r.status === 401 && envelopeOk(r) && r.json.error.code === 'AUTH_INVALID', detail: `status=${r.status} code=${r.json?.error?.code}` }
})
await check('login malformed body -> 4xx VALIDATION envelope', async () => {
  const r = await req('POST', '/auth/login', { body: { email: 123 }, cookie: '' })
  return { pass: (r.status === 400 || r.status === 422) && envelopeOk(r) && r.json.error.code === 'VALIDATION', detail: `status=${r.status} code=${r.json?.error?.code}` }
})
let oldCookie = ''
await check('login admin -> 200 + session cookie', async () => {
  jar = ''
  const r = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' }, cookie: '' })
  captureCookie(r.setc)
  oldCookie = jar
  return { pass: r.status === 200 && !!r.json?.accessToken && jar.includes('='), detail: `status=${r.status} cookie=${jar.split('=')[0]}=…` }
})
await check('/auth/me with cookie -> admin', async () => {
  const r = await req('GET', '/auth/me')
  return { pass: r.status === 200 && r.json?.user?.role === 'admin', detail: `status=${r.status} user=${r.json?.user?.email}` }
})
await check('refresh rotates; OLD cookie now rejected', async () => {
  const r = await req('POST', '/auth/refresh')
  captureCookie(r.setc)
  const newCookie = jar
  const oldTry = await req('GET', '/auth/me', { cookie: oldCookie })
  const newTry = await req('GET', '/auth/me', { cookie: newCookie })
  return { pass: r.status === 200 && (oldTry.status === 401 || oldTry.status === 403) && newTry.status === 200, detail: `refresh=${r.status} old=/me ${oldTry.status} new=/me ${newTry.status}` }
})
await check('anon /auth/me -> 401 envelope', async () => {
  const r = await req('GET', '/auth/me', { cookie: '' })
  return { pass: r.status === 401 && envelopeOk(r) && r.json.error.code === 'AUTH_REQUIRED', detail: `status=${r.status} code=${r.json?.error?.code}` }
})
await check('anon /admin/users -> 401/403 envelope', async () => {
  const r = await req('GET', '/admin/users', { cookie: '' })
  return { pass: (r.status === 401 || r.status === 403) && envelopeOk(r) && ['AUTH_REQUIRED','FORBIDDEN'].includes(r.json.error.code), detail: `status=${r.status} code=${r.json?.error?.code}` }
})
await check('admin /admin/users -> 200', async () => {
  const r = await req('GET', '/admin/users')
  return { pass: r.status === 200 && Array.isArray(r.json?.items ?? r.json), detail: `status=${r.status}` }
})

// --- 3. tokens create/list/delete ---
let tokenId = ''
await check('POST /auth/tokens -> token returned once', async () => {
  const r = await req('POST', '/auth/tokens', { body: { label: 'critic2' } })
  tokenId = r.json?.info?.id
  return { pass: r.status === 200 && /^mc_/.test(r.json?.token ?? '') && !!tokenId && r.json.info.prefix?.includes('…'), detail: `status=${r.status} id=${tokenId} prefix=${r.json?.info?.prefix}` }
})
await check('GET /auth/tokens lists without plaintext', async () => {
  const r = await req('GET', '/auth/tokens')
  const items = r.json?.items ?? r.json
  const found = Array.isArray(items) && items.some(t => t.id === tokenId)
  const leak = JSON.stringify(items ?? {}).includes('mc_')
  return { pass: r.status === 200 && found && !leak, detail: `status=${r.status} found=${found} plaintextLeak=${leak}` }
})
await check('DELETE /auth/tokens/{id} removes it', async () => {
  const r = await req('DELETE', `/auth/tokens/${tokenId}`)
  const after = await req('GET', '/auth/tokens')
  const items = after.json?.items ?? after.json
  return { pass: r.status === 200 && !items.some(t => t.id === tokenId), detail: `delete=${r.status} stillListed=${items.some(t => t.id === tokenId)}` }
})

// --- 4. error envelope: unknown message id ---
await check('GET /messages/unknown -> 404 NOT_FOUND envelope', async () => {
  const r = await req('GET', '/messages/msg_does_not_exist')
  return { pass: r.status === 404 && envelopeOk(r) && r.json.error.code === 'NOT_FOUND', detail: `status=${r.status} code=${r.json?.error?.code}` }
})
await check('POST body garbage on authed route -> VALIDATION envelope', async () => {
  const r = await req('POST', '/auth/tokens', { body: { label: {} } })
  return { pass: (r.status === 400 || r.status === 422) && envelopeOk(r) && r.json.error.code === 'VALIDATION', detail: `status=${r.status} code=${r.json?.error?.code}` }
})

// --- 5. visibility rule toggle ---
await check('PATCH rule_seed_allow_all enabled=false -> anon /messages empties', async () => {
  const p = await req('PATCH', '/admin/rules/rule_seed_allow_all', { body: { enabled: false } })
  const anon = await req('GET', '/messages', { cookie: '' })
  const items = anon.json?.items ?? []
  const denied = anon.status === 200 && items.length === 0
  const ruleDeny = anon.json?.error?.code === 'RULE_DENY'
  // flip back
  await req('PATCH', '/admin/rules/rule_seed_allow_all', { body: { enabled: true } })
  const restored = await req('GET', '/messages', { cookie: '' })
  const okRestore = restored.status === 200 && (restored.json?.items?.length ?? 0) > 0
  return { pass: p.status === 200 && (denied || ruleDeny) && okRestore, detail: `patch=${p.status} anonWhileOff=${anon.status} itemsOff=${items.length} errCode=${anon.json?.error?.code ?? '-'} itemsAfterRestore=${restored.json?.items?.length}` }
})

// --- 6. system folder delete -> error ---
await check('DELETE Inbox (system) -> error envelope', async () => {
  const fs = await req('GET', '/folders')
  const items = fs.json?.items ?? fs.json
  const inbox = items.find(f => f.name === 'Inbox')
  const r = await req('DELETE', `/folders/${inbox?.id}`)
  return { pass: r.status >= 400 && envelopeOk(r), detail: `inbox=${inbox?.id} system=${inbox?.system} delete=${r.status} code=${r.json?.error?.code}` }
})

// --- 7. filters retroactive run ---
await check('POST /filters + /filters/run moves matching messages', async () => {
  const fs = await req('GET', '/folders')
  const items = fs.json?.items ?? fs.json
  const archive = items.find(f => f.name === 'Archive')
  const before = await req('GET', `/messages?folder=${archive.id}`)
  const beforeCount = (before.json?.items ?? []).length
  const fr = await req('POST', '/filters', { body: { name: 'critic-move', match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Invoice' }] }, action: { kind: 'move', folderId: archive.id } } })
  const run = await req('POST', '/filters/run', { body: {} })
  const after = await req('GET', `/messages?folder=${archive.id}`)
  const afterCount = (after.json?.items ?? []).length
  const filterId = fr.json?.id
  if (filterId) await req('DELETE', `/filters/${filterId}`)
  return { pass: fr.status === 200 && run.status === 200 && (run.json?.applied ?? 0) > 0 && afterCount > beforeCount, detail: `filter=${fr.status}${fr.json?.error ? ' ' + fr.json.error.code + ' ' + fr.json.error.message : ''} applied=${run.json?.applied} archive ${beforeCount}->${afterCount}` }
})

// --- 8. search hits body ---
await check('GET /search?q= matches body text', async () => {
  const list = await req('GET', '/messages', { cookie: '' })
  const item = (list.json?.items ?? [])[0]
  const full = await req('GET', `/messages/${item.id}`, { cookie: '' })
  const body = full.json?.bodyText ?? full.json?.body?.text ?? ''
  const word = (body.match(/[A-Za-z]{8,}/) ?? [''])[0]
  if (!word) return { pass: false, detail: 'no body word found; bodyText len=' + body.length }
  const s = await req('GET', `/search?q=${encodeURIComponent(word)}`, { cookie: '' })
  const hits = s.json?.items ?? []
  return { pass: s.status === 200 && hits.some(h => h.id === item.id), detail: `word="${word}" hits=${hits.length} containsSource=${hits.some(h => h.id === item.id)}` }
})

// --- 9. logout ---
await check('POST /auth/logout kills session', async () => {
  const r = await req('POST', '/auth/logout')
  const me = await req('GET', '/auth/me')
  return { pass: r.status === 200 && (me.status === 401 || me.status === 403), detail: `logout=${r.status} me=${me.status}` }
})

import { writeFileSync } from 'node:fs'
const passCount = results.filter(r => r.pass).length
writeFileSync(new URL('./contract-results.json', import.meta.url), JSON.stringify({ pass: passCount, fail: results.length - passCount, results }, null, 2))
console.log(`\nTOTAL: ${passCount}/${results.length} PASS`)
