// RUN-2 M2 battery: per-chain rotation + replay-kill scoped to the chain.
import { writeFileSync } from 'node:fs'
import { APP, USER_PW } from './secrets.mjs'
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 200) : ''}`) }
const login = async () => {
  const r = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'u2@mc.test', password: USER_PW }) })
  const jar = r.headers.getSetCookie().map(c => c.split(';')[0])
  return { rt: jar.find(c => c.startsWith('mc_rt=')) }
}
const A = await login()
const B = await login()
const ra = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: A.rt } })
const aJar = ra.headers.getSetCookie().map(c => c.split(';')[0])
const A2 = aJar.find(c => c.startsWith('mc_rt='))
check('M2a: chain A rotation -> 200', ra.status === 200, ra.status)
const rb = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: B.rt } })
const bJar = rb.headers.getSetCookie().map(c => c.split(';')[0])
const B2 = bJar.find(c => c.startsWith('mc_rt='))
check('M2b: FIX — concurrent chain B still rotates (was 401 pre-fix)', rb.status === 200, `${rb.status} ${(await rb.text()).slice(0, 60)}`)
const replay = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: A.rt } })
check('M2c: replay of consumed A.rt -> 401 (chain compromised detection)', replay.status === 401, replay.status)
const a2 = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: A2 } })
check('M2d: replay-killed chain A: successor A2 now also 401 (chain revoked)', a2.status === 401, a2.status)
const b2 = await fetch(`${APP}/api/v1/auth/refresh`, { method: 'POST', headers: { cookie: B2 } })
check('M2e: FIX — chain B UNAFFECTED by A replay-kill (scoped, was user-wide)', b2.status === 200, `${b2.status} ${(await b2.text()).slice(0, 60)}`)
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-concurrent-run2.json', JSON.stringify(results, null, 1))
