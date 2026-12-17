// RUN-2 M3 battery on trust-proxy stack C (:18098, MC_TRUST_PROXY=1) via app :3120.
const APPC = 'http://127.0.0.1:3120'
import { writeFileSync } from 'node:fs'
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 220) : ''}`) }
// A: rotating XFF -> split buckets -> no 429 in 24 attempts (each bucket sees ~1)
let hits429 = 0
for (let i = 0; i < 24; i++) {
  const r = await fetch(`${APPC}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.55.${i}.${i}` }, body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrong-password-x' }) })
  if (r.status === 429) hits429++
}
check('M3t: with MC_TRUST_PROXY=1 rotating first-XFF splits limiter (no 429 across 24 distinct clients)', hits429 === 0, `429s=${hits429}`)
// B: SAME spoofed XFF -> shared bucket -> 429 at 21
let got = -1
for (let i = 0; i < 24; i++) {
  const r = await fetch(`${APPC}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }, body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrong-password-x' }) })
  if (r.status === 429) { got = i + 1; const b = await r.text(); check('M3t2: same-XFF bucket enforced (429 ~21) with envelope', got >= 19 && got <= 22 && b.includes('RATE_LIMITED'), `${got} ${b.slice(0, 100)}`); break }
}
if (got < 0) check('M3t2: same-XFF 429', false, 'none')
// C: adversarial note — under MC_TRUST_PROXY=1 the FIRST XFF is fully client-supplied,
// so a scripted attacker CAN mint unlimited buckets through the app (documented single-hop trade-off).
const c = await fetch(`${APPC}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1, 192.0.2.9' }, body: JSON.stringify({ email: 'nosuch@mc.test', password: 'wrong-password-x' }) })
console.log('ADVERSARIAL: spoofed-first-XFF request while bucket 203.0.113.7 is locked:', c.status, '(200/401 = attacker escapes the lockout by rotating XFF)')
check('M3t3: documented trade-off recorded (attacker can mint buckets with fresh XFF when trust=1)', c.status !== 429, c.status)
writeFileSync('C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/wire-xff-run2.json', JSON.stringify(results, null, 1))
