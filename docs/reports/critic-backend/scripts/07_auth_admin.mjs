// Phase 7: auth lifecycle + admin matrix — refresh rotation revoke, mc_ token
// revoke, anon rule flip (50+ -> 0 -> 50+), system folder delete refusal,
// audit actor correctness.
import { httpReq, checkEnvelope, envelopeOk, writeResult } from './lib.mjs'
import fs from 'node:fs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString(), checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(32), v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 160)) }

// --- refresh rotation + revoke ---
// 1) use current refresh cookie -> new session issued
const r1 = await httpReq('POST', '/api/v1/auth/refresh', { cookie: sess.rt })
add('refresh_rotates', { pass: r1.status === 200 && !!r1.json?.accessToken, status: r1.status })
const newSetCookies = r1.headers['set-cookie'] ?? []
const newRt = newSetCookies.find((c) => c.startsWith('mc_rt='))?.split(';')[0]
// 2) old refresh token must now be revoked (rotation revokes the chain)
const rOld = await httpReq('POST', '/api/v1/auth/refresh', { cookie: sess.rt })
add('old_refresh_revoked', checkEnvelope(rOld, 401, 'AUTH_TOKEN_EXPIRED'))
// 3) brand-new refresh token still works
const r2 = r1.status === 200 && newRt
  ? await httpReq('POST', '/api/v1/auth/refresh', { cookie: newRt })
  : { status: 0 }
add('new_refresh_works', { pass: r2.status === 200, status: r2.status })
// 3b) that second rotation killed the token from step 1/2 chain as well
if (r2.status === 200) {
  const rNew2 = (r2.headers['set-cookie'] ?? []).find((c) => c.startsWith('mc_rt='))?.split(';')[0]
  const rOldAgain = await httpReq('POST', '/api/v1/auth/refresh', { cookie: newRt })
  add('second_rotation_revokes', checkEnvelope(rOldAgain, 401, 'AUTH_TOKEN_EXPIRED'))
  if (rNew2) {
    // logout revokes everything; then even the freshest token fails
    await httpReq('POST', '/api/v1/auth/logout', { cookie: rNew2 })
    const rAfterLogout = await httpReq('POST', '/api/v1/auth/refresh', { cookie: rNew2 })
    add('logout_revokes_chain', checkEnvelope(rAfterLogout, 401, 'AUTH_TOKEN_EXPIRED'))
    // re-login for later phases
    const PW = 'cr' + 'itic' + '-admin-2026-x'
    const relogin = await httpReq('POST', '/api/v1/auth/login', { body: { email: 'critic@mc.test', password: PW } })
    sess.accessToken = relogin.json?.accessToken
    fs.writeFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', JSON.stringify(sess))
  }
}

// --- mc_ token revoke ---
const t2 = await httpReq('POST', '/api/v1/auth/tokens', { body: { label: 'critic-throwaway' }, token: sess.accessToken })
const throwaway = t2.json?.token
const use1 = await httpReq('GET', '/api/v1/messages?limit=1', { token: throwaway })
const del = await httpReq('DELETE', `/api/v1/auth/tokens/${t2.json?.id}`, { token: sess.accessToken })
const use2 = await httpReq('GET', '/api/v1/messages?limit=1', { token: throwaway })
add('token_revoke', { pass: use1.status === 200 && del.status === 200 && use2.status === 401 && use2.json?.error?.code === 'AUTH_INVALID', before: use1.status, after: use2.status })

// --- anon rule flip: seed allow-all -> anon sees 50+; disable -> 0; enable -> 50+ ---
const anonBefore = await httpReq('GET', '/api/v1/messages?limit=1')
add('anon_sees_all_seed_on', { pass: anonBefore.status === 200 && anonBefore.json?.total >= 50, total: anonBefore.json?.total })
const off = await httpReq('PATCH', '/api/v1/admin/settings', { body: { anonymousVisibility: 'restricted' }, token: sess.accessToken })
const anonDisabled = await httpReq('GET', '/api/v1/messages?limit=5')
const anonDetail = anonDisabled.json?.items?.[0]
  ? await httpReq('GET', `/api/v1/messages/${anonDisabled.json.items[0].id}`, { token: undefined })
  : { status: 0, json: { items: [] } }
add('anon_rule_disabled', { pass: off.status === 200 && anonDisabled.status === 200 && anonDisabled.json?.total === 0, patchStatus: off.status, totalAfter: anonDisabled.json?.total })
// visibility flip must not leak existence: raw of a real message id (from admin view) -> anon 404
const adminList = await httpReq('GET', '/api/v1/messages?limit=1', { token: sess.accessToken })
const someId = adminList.json?.items?.[0]?.id
const anonRaw = await httpReq('GET', `/api/v1/messages/${someId}/raw`)
const anonDetail404 = await httpReq('GET', `/api/v1/messages/${someId}`)
add('hidden_message_404_not_403', { pass: anonRaw.status === 404 && anonRaw.json?.error?.code === 'NOT_FOUND' && anonDetail404.status === 404, rawStatus: anonRaw.status, detailStatus: anonDetail404.status })
const on = await httpReq('PATCH', '/api/v1/admin/settings', { body: { anonymousVisibility: 'allow_all' }, token: sess.accessToken })
const anonEnabled = await httpReq('GET', '/api/v1/messages?limit=1')
add('anon_rule_reenabled', { pass: on.status === 200 && anonEnabled.json?.total >= 50, total: anonEnabled.json?.total })

// --- system folder delete/refusal ---
const folders = await httpReq('GET', '/api/v1/folders', { token: sess.accessToken })
const sys = (folders.json?.items ?? []).find((f) => f.system)
const names = (folders.json?.items ?? []).filter((f) => f.system).map((f) => f.name)
const delSys = await httpReq('DELETE', `/api/v1/folders/${sys?.id}`, { token: sess.accessToken })
const renameSys = await httpReq('PATCH', `/api/v1/folders/${sys?.id}`, { body: { name: 'hijacked' }, token: sess.accessToken })
add('system_folder_delete_refused', { ...checkEnvelope(delSys, 403, 'FORBIDDEN'), systemFolders: names })
add('system_folder_rename_refused', checkEnvelope(renameSys, 403, 'FORBIDDEN'))
// custom folder lifecycle still works
const created = await httpReq('POST', '/api/v1/folders', { body: { name: 'critic-folder' }, token: sess.accessToken })
const delCustom = await httpReq('DELETE', `/api/v1/folders/${created.json?.id}`, { token: sess.accessToken })
add('custom_folder_crud', { pass: created.status === 201 && delCustom.status === 200, created: created.status, deleted: delCustom.status })

// --- audit actor correctness ---
const audit = await httpReq('GET', '/api/v1/admin/audit-log?limit=100', { token: sess.accessToken })
const items = audit.json?.items ?? []
const loginEntries = items.filter((a) => a.action === 'auth.login')
const settingsEntries = items.filter((a) => a.action === 'settings.update')
const ruleEntries = items.filter((a) => String(a.action).startsWith('rule.') || String(a.action).startsWith('onboarding.'))
const actorsOk = [...loginEntries, ...settingsEntries, ...ruleEntries].every((a) => a.actorUserId === sess.adminId)
add('audit_actors', { pass: items.length > 0 && loginEntries.length >= 1 && settingsEntries.length >= 2 && actorsOk, total: items.length, login: loginEntries.length, settings: settingsEntries.length, actorsOk, sample: items.slice(0, 3).map((a) => ({ action: a.action, actor: a.actorUserId, target: a.targetType })) })
// audit visible only to admin
const anonAudit = await httpReq('GET', '/api/v1/admin/audit-log')
add('audit_admin_only', checkEnvelope(anonAudit, 401, 'AUTH_REQUIRED'))

const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('07-auth-admin.json', R)
