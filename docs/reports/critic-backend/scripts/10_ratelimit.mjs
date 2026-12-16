// Phase 10: rate limit on /auth/login — hammer 30x wrong creds -> 429 envelope
// (route limit 20/min), other routes unaffected (scoped, not global).
import { httpReq, checkEnvelope, writeResult } from './lib.mjs'
import fs from 'node:fs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString(), checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(28), v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 200)) }
const codes = []
for (let i = 0; i < 30; i++) {
  const res = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'attacker@x.test', password: 'wrong' + i } })
  codes.push(res.status)
  if (res.status === 429 && codes.filter((c) => c === 429).length === 1) R.first429Index = i
  if (res.status === 429) R.first429Body = res.text.slice(0, 200)
}
const n429 = codes.filter((c) => c === 429).length
const n401 = codes.filter((c) => c === 401).length
add('login_hammer_429', { pass: n429 > 0 && n401 > 0, codes429: n429, codes401: n401, first429Index: R.first429Index })
add('ratelimit_envelope', { pass: !!R.first429Body && R.first429Body.includes('"code":"RATE_LIMITED"'), body: R.first429Body })
// scoped: message list + healthz still fine during lockout
const msg = await httpReq('GET', '/api/v1/messages?limit=1', { token: sess.accessToken })
const hz = await httpReq('GET', '/healthz')
add('rate_limit_scoped', { pass: msg.status === 200 && hz.status === 200, msg: msg.status, healthz: hz.status })
R.codeSequence = codes
const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('10-ratelimit.json', R)
