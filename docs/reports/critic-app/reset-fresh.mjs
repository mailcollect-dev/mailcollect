const B = 'http://localhost:3100/api/v1'
const r = await fetch(B + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@critic.dev', password: 'CriticPass123' }) })
const ck = (r.headers.getSetCookie() ?? []).map(c => c.split(';')[0]).join('; ')
const f = await fetch(B + '/admin/dev/fresh', { method: 'POST', headers: { cookie: ck } })
console.log('fresh', f.status)
const s = await fetch(B + '/setup/status')
console.log(await s.text())
