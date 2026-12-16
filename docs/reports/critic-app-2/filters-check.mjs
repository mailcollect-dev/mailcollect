// Focused re-test: filters/run retroactive with a subject word that exists.
const BASE = 'http://localhost:3107/api/v1'
let jar = ''
async function req(method, path, { body, cookie = jar } = {}) {
  const h = cookie ? { cookie } : {}
  if (body !== undefined) h['content-type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined })
  for (const c of res.headers.getSetCookie?.() ?? []) { const kv = (c.match(/^([^;]+)/) ?? [])[1]; if (kv && kv.split('=')[1]) { const n = kv.split('=')[0]; jar = jar.split(/;\s*/).filter(p => p.split('=')[0] !== n).filter(Boolean).concat(kv).join('; ') } }
  const t = await res.text(); let j = null; try { j = JSON.parse(t) } catch {}
  return { status: res.status, json: j }
}
const login = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' }, cookie: '' })
const fs = await req('GET', '/folders')
const archive = (fs.json.items ?? fs.json).find(f => f.name === 'Archive')
const subj = await req('GET', '/messages?subject=Payment')
console.log('subject=Payment total:', subj.json.total)
const already = (await req('GET', `/messages?folder=${archive.id}`)).json.total
console.log('archive before:', already)
const f = await req('POST', '/filters', { body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Payment' }] }, actions: [{ type: 'moveTo', folderIds: [archive.id] }] } })
console.log('filter create:', f.status, f.json?.id ?? JSON.stringify(f.json).slice(0, 200))
const run = await req('POST', '/filters/run', { body: {} })
console.log('run:', run.status, JSON.stringify(run.json))
const after = (await req('GET', `/messages?folder=${archive.id}`)).json.total
console.log('archive after:', after)
// verify a specific moved message now reports the archive folder in state
const list = await req('GET', `/messages?folder=${archive.id}`)
console.log('archive sample:', list.json.items.slice(0, 3).map(m => m.subject))
if (f.json?.id) await req('DELETE', `/filters/${f.json.id}`)
console.log(f.status === 200 && run.json?.applied > 0 && after > already ? 'FILTERS RETROACTIVE: PASS' : 'FILTERS RETROACTIVE: FAIL')
