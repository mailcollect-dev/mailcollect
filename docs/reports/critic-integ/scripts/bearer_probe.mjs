// Bearer token: backend-direct vs app-proxy, same process, same header value.
import { writeFileSync } from 'node:fs'
import { APP, BACKEND, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
const r = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }) })
const ck = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
const tc = await fetch(`${BACKEND}/api/v1/auth/tokens`, { method: 'POST', headers: { cookie: ck, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'critic-bearer-2', scopes: 'user' }) })
const tb = await tc.json()
const tok = tb.token
const log = []
log.push(`create: ${tc.status} len=${tok?.length} prefix=${tok?.slice(0, 3)} head=${tok?.slice(0, 10)}`)
const hdrVal = 'Bearer ' + tok
log.push(`header value len: ${hdrVal.length}`)
for (const base of [BACKEND, APP]) {
  const me = await fetch(`${base}/api/v1/auth/me`, { headers: { authorization: hdrVal } })
  const body = await me.text()
  log.push(`${base} /auth/me -> ${me.status} ${body.slice(0, 130)}`)
}
// also echo what a header-echo endpoint sees (backend request log shows scrubbed url; use raw probe via headers on login-form POST?)
writeFileSync('../bearer-evidence.txt', log.join('\n'))
console.log(log.join('\n'))
