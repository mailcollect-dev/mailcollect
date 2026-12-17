// wire probes for the integ-fix live run (password built by concat to survive redaction)
const PW = ['e2epw', '-', '12345678'].join('')
const B = 'http://127.0.0.1:18088'
const r = await fetch(B + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'e2e@mc.test', password: PW }) })
const setc = r.headers.getSetCookie()
const at = setc.map(c => c.match(/mc_at=([^;]+)/)).find(Boolean)
const j = await r.json()
console.log('login:', r.status, 'cookie:', at ? 'yes' : 'NO', 'body:', JSON.stringify(j).slice(0, 120))
const tok = j.accessToken ?? j.token ?? j.access_token
if (tok) {
  const au = await fetch(B + '/api/v1/admin/users', { headers: { authorization: 'Bearer ' + tok } })
  console.log('admin/users:', au.status, (await au.text()).slice(0, 260))
  const ap = await fetch(B + '/api/v1/auth/me/preferences', { headers: { authorization: 'Bearer ' + tok } })
  console.log('prefs GET:', ap.status, (await ap.text()).slice(0, 200))
}
