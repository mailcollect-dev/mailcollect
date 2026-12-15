// Part 3 — corrected: anonymous counts without cookie, deny-rule detail as anon, filter retro run with valid actions.
const BASE = 'http://localhost:3100/api/v1'
const results = []
const ok = (n, p, d = '') => results.push({ name: n, pass: p, detail: String(d).slice(0, 260) })
let ADMIN = '', USERC = ''
async function req(method, path, body, as = 'anon') {
  const cookie = as === 'admin' ? ADMIN : as === 'user' ? USERC : ''
  const res = await fetch(BASE + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined })
  const sc = res.headers.getSetCookie?.() ?? []
  if (as === 'admin' && sc.length) ADMIN = sc.map(c => c.split(';')[0]).join('; ')
  if (as === 'user' && sc.length) USERC = sc.map(c => c.split(';')[0]).join('; ')
  let json = null; try { json = await res.json() } catch {}
  return { status: res.status, json }
}
const env = (j) => j?.data?.error ?? j?.error ?? null
await req('POST', '/auth/login', { email: 'admin@critic.dev', password: 'CriticPass123' }, 'admin')

// clean up stray ftp webhook
{
  const list = await req('GET', '/admin/webhooks', undefined, 'admin')
  const arr = list.json?.items ?? list.json ?? []
  for (const w of arr) if (!String(w.url).startsWith('http://127.0.0.1:4099') && !['https://hooks.acme.dev/mail-collect', 'http://localhost:4000/ingest'].includes(w.url)) await req('DELETE', `/admin/webhooks/${w.id}`, undefined, 'admin')
  ok('stray test webhooks cleaned', true, `remaining=${(await req('GET', '/admin/webhooks', undefined, 'admin').then(r => r.json))?.length}`)
}

// anon visibility toggle, counted as TRUE anonymous
{
  const t0 = (await req('GET', '/messages?limit=1')).json?.total
  await req('PATCH', '/admin/settings', { seededAllowAllActive: false }, 'admin')
  const t1 = (await req('GET', '/messages?limit=1')).json?.total
  const anonDetail = await req('GET', '/messages/msg_013')
  await req('PATCH', '/admin/settings', { seededAllowAllActive: true }, 'admin')
  const t2 = (await req('GET', '/messages?limit=1')).json?.total
  const back = await req('GET', '/messages/msg_013')
  ok('seed allow-all toggle -> anon visibility changes at query time', t0 > 10 && t1 < t0 && t2 === t0 && anonDetail.status >= 400 && back.status === 200, `list ${t0}->${t1}->${t2}; detail ${anonDetail.status}(${env(anonDetail.json)?.code}) -> ${back.status}`)
}

// deny rule detail as true anon
{
  const nr = await req('POST', '/admin/rules', { kind: 'deny', targets: [{ kind: 'anonymous' }], enabled: true, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] } }, 'admin')
  const listB = (await req('GET', '/messages?query=Payment')).json
  const listA = (await req('GET', '/messages?query=Payment')).json
  const det = await req('GET', '/messages/msg_013')
  await req('DELETE', `/admin/rules/${nr.json?.id}`, undefined, 'admin')
  const det2 = await req('GET', '/messages/msg_013')
  ok('deny rule: list drops, detail denied, delete restores', listB?.total === 1 && listA?.total === 0 && det.status >= 400 && det2.status === 200, `list ${listB?.total}->${listA?.total}; detail ${det.status}(${env(det.json)?.code}) -> ${det2.status}`)
}

// retroactive filter run with valid actions as critic-u (u_0012)
{
  await req('POST', '/auth/login', { email: 'critic-u@acme.dev', password: 'criticpass1' }, 'user')
  const f = await req('POST', '/filters', { order: 5, stop: false, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] }, actions: [{ type: 'markRead' }, { type: 'star' }] }, 'user')
  const run = await req('POST', '/filters/run', {}, 'user')
  const st = await req('GET', '/messages/msg_013', undefined, 'user')
  ok('filter retro run: star+markRead applied', f.status === 200 && (run.json?.applied ?? 0) >= 1 && st.json?.starred === true && st.json?.read === true, `f=${f.status} applied=${run.json?.applied} state read=${st.json?.read} starred=${st.json?.starred}`)
  await req('DELETE', `/filters/${f.json?.id}`, undefined, 'user')
  // moveTo with empty folderIds rejected per shared FilterAction
  const badmv = await req('POST', '/filters', { order: 6, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'x' }] }, actions: [{ type: 'moveTo', folderIds: [] }] }, 'user')
  ok('moveTo empty folderIds -> VALIDATION (shared schema)', badmv.status === 422 && env(badmv.json)?.code === 'VALIDATION', `${badmv.status} ${env(badmv.json)?.code}`)
  // stop flag honored: two filters, first stops
  await req('POST', '/filters', { order: 0, stop: true, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'reset' }] }, actions: [{ type: 'star' }] }, 'user')
  await req('POST', '/filters', { order: 1, stop: false, match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'reset' }] }, actions: [{ type: 'markRead' }] }, 'user')
  const run2 = await req('POST', '/filters/run', {}, 'user')
  const resetMsg = (await req('GET', '/messages?query=reset', undefined, 'user')).json?.items?.[0]
  ok('stop flag: second matching filter does not run', resetMsg && resetMsg.starred === true && resetMsg.read === false, JSON.stringify(resetMsg && { id: resetMsg.id, read: resetMsg.read, starred: resetMsg.starred }))
  const fl = (await req('GET', '/filters', undefined, 'user').then(r => r.json?.items ?? r.json)) ?? []
  for (const x of fl) await req('DELETE', `/filters/${x.id}`, undefined, 'user')
}

// real HTTP delivery attempt? (probe listener)
{
  const { createServer } = await import('node:http')
  const hits = []
  const srv = createServer((req2, res2) => { hits.push(req2.url); res2.writeHead(200); res2.end('{}') })
  await new Promise(r => srv.listen(4123, '127.0.0.1', r))
  await req('POST', '/admin/webhooks', { url: 'http://127.0.0.1:4123/hook', boundTarget: 'rule:rule_seed_allow_all' }, 'admin')
  await req('POST', '/ingest/simulate', undefined, 'admin')
  await new Promise(r => setTimeout(r, 2000))
  srv.close()
  const wlist = (await req('GET', '/admin/webhooks', undefined, 'admin').then(r => r.json)) ?? []
  const w = wlist.find(x => x.url.includes(':4123'))
  if (w) await req('DELETE', `/admin/webhooks/${w.id}`, undefined, 'admin')
  ok('webhook makes REAL HTTP delivery (harness can verify)', hits.length > 0, `listener hits=${hits.length} (mock may be simulated)`)
}

// system folders for NEW user (bug candidate)
{
  const fa = (await req('GET', '/folders', undefined, 'admin').then(r => r.json))
  const fu = (await req('GET', '/folders', undefined, 'user').then(r => r.json))
  ok('new users get system folders (Inbox/Starred/Archive)', Array.isArray(fa) && fa.some(f => f.system) && Array.isArray(fu) && fu.some(f => f.system), `admin folders=${JSON.stringify(fa)?.slice(0, 120)} user=${JSON.stringify(fu)?.slice(0, 120)}`)
}

const fails = results.filter(r => !r.pass)
console.log(JSON.stringify({ total: results.length, pass: results.length - fails.length, fail: fails.length, results }, null, 1))
