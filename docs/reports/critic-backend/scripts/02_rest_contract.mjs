// Phase 1-2: boot smoke + REST contract abuse + auth setup for later phases
import { httpReq, checkEnvelope, envelopeOk, writeResult } from './lib.mjs'
import fs from 'node:fs'

const PW = 'cr' + 'itic' + '-admin-2026-x'
const R = { ts: new Date().toISOString(), checks: {} }
const add = (name, v) => { R.checks[name] = v; console.log(name.padEnd(34), v.pass === false ? 'FAIL' : (v.pass === true ? 'PASS' : JSON.stringify(v).slice(0, 80))) }

// 1. healthz / metrics
const hz = await httpReq('GET', '/healthz')
const hz2 = await httpReq('GET', '/api/v1/healthz')
const met = await httpReq('GET', '/metrics')
add('healthz', { pass: hz.status === 200 && hz.json?.ok === true, body: hz.text })
add('healthz_prefixed', { pass: hz2.status === 200, body: hz2.text })
add('metrics_prometheus', { pass: met.status === 200 && met.text.includes('# HELP'), sample: met.text.split('\n').filter((l) => l.startsWith('mailcollect') || l.includes('mailcollect')).slice(0, 8) })

// 2. login as bootstrap admin
const login = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'critic@mc.test', password: PW } })
add('login_admin', { pass: login.status === 200 && !!login.json?.accessToken, user: login.json?.user })
if (login.status !== 200) { writeResult('02-rest-contract.json', R); process.exit(1) }
const accessToken = login.json.accessToken
const adminId = login.json.user.id
const setCookies = login.headers['set-cookie'] ?? []
const at = setCookies.find((c) => c.startsWith('mc_at='))?.split(';')[0]
const rt = setCookies.find((c) => c.startsWith('mc_rt='))?.split(';')[0]

// 3. create personal API token (mc_*) and verify dual Bearer auth
const tok = await httpReq('POST', '/api/v1/auth/tokens', { body: { label: 'critic-token', scopes: 'user' }, token: accessToken })
const mcToken = tok.json?.token
add('api_token_create', { pass: tok.status === 201 && typeof mcToken === 'string' && mcToken.startsWith('mc_'), prefix: tok.json?.prefix })
const viaMc = await httpReq('GET', '/api/v1/messages', { token: mcToken })
const viaJwt = await httpReq('GET', '/api/v1/messages', { token: accessToken })
add('bearer_dual_auth', { pass: viaMc.status === 200 && viaJwt.status === 200, mc: viaMc.status, jwt: viaJwt.status })
const badMc = await httpReq('GET', '/api/v1/messages', { token: 'mc_definitely_not_a_token' })
add('bearer_mc_invalid', checkEnvelope(badMc, 401, 'AUTH_INVALID'))

// 4. malformed JSON body -> VALIDATION envelope
const badJson = await httpReq('POST', '/api/v1/auth/login', { raw: '{oops not json' })
add('malformed_json_body', checkEnvelope(badJson, 400, 'VALIDATION'))
const badJson2 = await httpReq('PATCH', '/api/v1/messages/msg_x/state', { raw: 'garbage{{', token: accessToken })
add('malformed_json_state', checkEnvelope(badJson2, 400, 'VALIDATION'))

// 5. wrong content type -> VALIDATION envelope (415)
const badCt = await httpReq('POST', '/api/v1/auth/login', { raw: 'email=x', headers: { 'content-type': 'text/plain' } })
add('wrong_content_type', checkEnvelope(badCt, 415, 'VALIDATION'))

// 6. schema-invalid body -> 422 VALIDATION with details
const badSchema = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'not-an-email' } })
add('schema_invalid_422', {
  pass: badSchema.status === 422 && envelopeOk(badSchema.json) && badSchema.json?.error?.code === 'VALIDATION' && Array.isArray(badSchema.json?.error?.details?.issues),
  status: badSchema.status, code: badSchema.json?.error?.code,
})

// 7. unknown routes -> 404 NOT_FOUND envelope (both prefixes, all methods)
const u1 = await httpReq('GET', '/api/v1/definitely-not-a-route')
const u2 = await httpReq('GET', '/definitely-not-a-route')
const u3 = await httpReq('DELETE', '/api/v1/messages/nope-nope')
add('unknown_route_api', checkEnvelope(u1, 404, 'NOT_FOUND'))
add('unknown_route_root', checkEnvelope(u2, 404, 'NOT_FOUND'))
add('unknown_msg_delete', checkEnvelope(u3, 404, 'NOT_FOUND'))

// 8. oversized REST body (Fastify bodyLimit) -> 413 VALIDATION envelope
const huge = { url: 'http://127.0.0.1:1/x', boundTarget: { kind: 'anonymous' }, secret: 'x'.repeat(2_000_000) }
const over = await httpReq('POST', '/api/v1/admin/webhooks', { body: huge, token: accessToken })
add('oversized_body_413', checkEnvelope(over, 413, 'VALIDATION'))

// 9. SQL-injection-ish query params -> no 5xx, DB intact afterwards
const before = await httpReq('GET', '/api/v1/messages?limit=1', { token: accessToken })
const totalBefore = before.json?.total
const sqli = await httpReq('GET', "/api/v1/messages?folder=inbox'%20OR%201=1--&subject=%25'--;DROP%20TABLE%20messages;--&from=a'%20OR%20'a'='a&query=1%27%20UNION%20SELECT%20passwordHash%20FROM%20users--", { token: accessToken })
const after = await httpReq('GET', '/api/v1/messages?limit=1', { token: accessToken })
const hzAfter = await httpReq('GET', '/healthz')
add('sqli_params', {
  pass: sqli.status < 500 && after.status === 200 && after.json?.total === totalBefore && hzAfter.json?.ok === true,
  status: sqli.status, items: sqli.json?.items?.length ?? sqli.json?.error?.code, totalBefore, totalAfter: after.json?.total,
})

// 10. unicode + very long subject search
const uniQ = 'ünïcödé 🔍 émoji '.repeat(20) // ~300 chars
const srch = await httpReq('GET', `/api/v1/search?q=${encodeURIComponent(uniQ)}`, { token: accessToken })
const longSubject = ['SUBJ-', ...Array(800).fill('ü🔍')].join('') // ~4000 chars, valid surrogate pairs
const longList = await httpReq('GET', `/api/v1/messages?subject=${encodeURIComponent(longSubject)}`, { token: accessToken })
add('unicode_search', { pass: srch.status < 500, status: srch.status, code: srch.json?.error?.code, items: srch.json?.items?.length })
add('very_long_subject_list', { pass: longList.status < 500, status: longList.status, items: longList.json?.items?.length, code: longList.json?.error?.code })

// 11. anon identity on /auth/me without credentials
const me = await httpReq('GET', '/api/v1/auth/me')
add('anon_me', { pass: me.status === 200 && me.json?.anonymous === true, body: { id: me.json?.id, role: me.json?.role } })

// 12. admin guard: anon hitting admin routes
const adminAnon = await httpReq('GET', '/api/v1/admin/rules')
add('admin_requires_auth', checkEnvelope(adminAnon, 401, 'AUTH_REQUIRED'))

fs.writeFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', JSON.stringify({ accessToken, adminId, mcToken, at, rt }))
R.session = { adminId, hasAt: !!at, hasRt: !!rt, mcTokenPrefix: mcToken?.slice(0, 11) }
const fails = Object.values(R.checks).filter((c) => c.pass === false)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails.map((_, i) => Object.keys(R.checks)[i]).slice(0, 0) }
R.summary.failedNames = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
writeResult('02-rest-contract.json', R)
