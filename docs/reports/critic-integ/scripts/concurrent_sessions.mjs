// Concurrent same-user sessions: two logins -> does refresh in A kill B's mc_rt?
import { APP, USER_PW } from './secrets.mjs'
const login = async () => {
  const r = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'u2@mc.test', password: USER_PW }) })
  const ck = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  return { ck, rt: (r.headers.getSetCookie().find(c => c.startsWith('mc_rt')) || '').split(';')[0] }
}
const A = await login()
const B = await login()
console.log('two logins ok; distinct mc_rt:', A.rt !== B.rt)
const ra = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: A.rt } })
console.log('refresh A:', ra.status)
const rb = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: B.rt } })
console.log('refresh B after A rotated:', rb.status, (await rb.text()).slice(0, 120))
