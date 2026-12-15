// Critic contract check — live API against shared zod schemas. Read-only judge, no repo edits.
import {
  ErrorEnvelope, SessionResponse, MessageSummary, MessageDetail, ListResult,
  Folder, MessageFilter, VisibilityRule, LoginRequest, UserCreateRequest,
  ConditionGroup, AdminSettingsPatch,
} from 'file:///C:/Users/mauro/projects/mailcollect/shared/src/index.ts'

const BASE = 'http://localhost:3100/api/v1'
const results = []
const ok = (name, pass, detail = '') => results.push({ name, pass, detail: String(detail).slice(0, 300) })

async function req(method, path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}
// shared envelope as actually served (nested under h3 data)
function servedEnvelope(j) { return j?.data?.error ?? j?.error ?? null }

// ---- 1. setup + login ----
{
  const r = await req('GET', '/setup/status')
  ok('setup/status', r.status === 200 && r.json?.needsSetup === false, JSON.stringify(r.json))
  const good = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'admin1234' } })
  const sv = SessionResponse.safeParse(good.json)
  ok('login admin SessionResponse schema', sv.success, sv.success ? '' : JSON.stringify(sv.error.issues)?.slice(0, 250))
  ok('login status 200', good.status === 200, good.status)
  const bad = await req('POST', '/auth/login', { body: { email: 'admin@mailcollect.dev', password: 'wrong' } })
  const env = servedEnvelope(bad.json)
  ok('login wrong pw -> 401 + envelope code', bad.status === 401 && ['AUTH_INVALID', 'AUTH_REQUIRED'].includes(env?.code), `${bad.status} ${env?.code}`)
}
const ADMIN = 'mc_demo_admin'
const aliceTok = 'mc_demo_alice'

// ---- 2. anonymous list + filters ----
{
  const all = await req('GET', '/messages')
  const lv = ListResult.safeParse(all.json)
  ok('anon list ListResult schema', lv.success, lv.success ? `total=${all.json.total}` : JSON.stringify(lv.error.issues)?.slice(0, 250))
  const item = lv.success ? lv.data.items[0] : null
  if (item) { const s = MessageSummary.safeParse(item); ok('anon list item MessageSummary schema', s.success, s.success ? '' : JSON.stringify(s.error.issues)?.slice(0, 250)) }
  ok('anon sees ~40+ messages', all.json?.total >= 40, `total=${all.json?.total}`)
  const unread = await req('GET', '/messages?read=unread&limit=200')
  ok('filter read=unread subsets all', unread.status === 200 && unread.json?.items?.every(m => m.read === false) && unread.json?.total < all.json?.total, `unread=${unread.json?.total} all=${all.json?.total}`)
  const q = await req('GET', '/messages?query=stripe')
  ok('search query=stripe hits', q.status === 200 && q.json?.total > 0 && q.json.items.every(m => (m.subject + m.from + m.snippet).toLowerCase().includes('stripe')), `total=${q.json?.total}`)
  const from = await req('GET', '/messages?from=no-reply@acme.dev')
  ok('filter from=', from.status === 200 && from.json?.total > 0 && from.json.items.every(m => m.from.includes('no-reply@acme.dev')), `total=${from.json?.total}`)
  const badq = await req('GET', '/messages?limit=9999')
  ok('bad query param -> VALIDATION', badq.status === 400 && servedEnvelope(badq.json)?.code === 'VALIDATION', `${badq.status} ${servedEnvelope(badq.json)?.code}`)
}

// ---- 3. message detail / raw / attachments ----
{
  const all = await req('GET', '/messages?limit=200')
  const id = all.json.items[0].id
  const det = await req('GET', `/messages/${id}`)
  const dv = MessageDetail.safeParse(det.json)
  ok('message detail MessageDetail schema', dv.success, dv.success ? '' : JSON.stringify(dv.error.issues)?.slice(0, 250))
  const raw = await fetch(`${BASE}/messages/${id}/raw`)
  const rawText = await raw.text()
  ok('raw MIME endpoint', raw.status === 200 && /Message-ID|Received|From:/i.test(rawText), `${raw.status} len=${rawText.length} ${rawText.slice(0, 60).replace(/\n/g, ' ')}`)
  const withAtt = all.json.items.find(m => m.hasAttachments)
  if (withAtt) {
    const atts = await req('GET', `/messages/${withAtt.id}/attachments`)
    const one = atts.json?.items?.[0] ?? atts.json?.[0] ?? atts.json
    const file = await fetch(`${BASE}/messages/${withAtt.id}/attachments/${one?.id ?? one?.attachmentId}`)
    ok('attachments list+download', atts.status === 200 && file.status === 200, `${atts.status}/${file.status} ${one?.filename ?? JSON.stringify(one)?.slice(0, 80)}`)
  } else ok('attachments list+download', false, 'no message with attachments in anon list')
  const miss = await req('GET', '/messages/msg_zzz')
  ok('missing message -> 404 NOT_FOUND', miss.status === 404 && servedEnvelope(miss.json)?.code === 'NOT_FOUND', `${miss.status} ${servedEnvelope(miss.json)?.code}`)
}

// ---- 4. state PATCH (anon): star + folder assign + soft delete ----
let createdFolderId = null
{
  const all = await req('GET', '/messages?limit=5')
  const id = all.json.items[0].id
  const st = await req('PATCH', `/messages/${id}/state`, { body: { starred: true } })
  const stOk = st.status === 200 && (st.json?.starred === true || st.json?.state?.starred === true || st.json?.data?.starred === true)
  ok('PATCH state star', stOk, `${st.status} ${JSON.stringify(st.json)?.slice(0, 120)}`)
  const starred = await req('GET', '/messages?starred=true')
  ok('filter starred=true contains it', starred.json?.items?.some(m => m.id === id), `total=${starred.json?.total}`)
  const fc = await req('POST', '/folders', { body: { name: 'Critic Folder' } })
  const fv = Folder.safeParse(fc.json)
  createdFolderId = fv.success ? fv.data.id : null
  ok('create folder Folder schema', fv.success, fv.success ? fv.data.id : JSON.stringify(fc.json)?.slice(0, 150))
  if (createdFolderId) {
    const pa = await req('PATCH', `/messages/${id}/state`, { body: { folderIds: [createdFolderId] } })
    const inFolder = await req('GET', `/messages?folder=${createdFolderId}`)
    ok('PATCH folderIds + folder filter', pa.status === 200 && inFolder.json?.items?.some(m => m.id === id), `filter total=${inFolder.json?.total}`)
    const fr = await req('PATCH', `/folders/${createdFolderId}`, { body: { name: 'Critic Folder Renamed' } })
    ok('rename folder', fr.status === 200 && fr.json?.name === 'Critic Folder Renamed', `${fr.status} ${fr.json?.name}`)
    const sysFolders = await req('GET', '/folders')
    const starredFolder = sysFolders.json?.items?.find(f => f.name === 'Starred') ?? sysFolders.json?.find(f => f.name === 'Starred')
    const del = await req('DELETE', `/folders/${starredFolder?.id}`)
    const sysBlocked = del.status >= 400 && servedEnvelope(del.json)?.code
    ok('DELETE system /folders/Starred blocked', !!sysBlocked, `${del.status} ${sysBlocked} ${JSON.stringify(del.json)?.slice(0, 120)}`)
  }
  const delm = await req('DELETE', `/messages/${id}`)
  const after = await req('GET', `/messages/${id}`)
  ok('soft delete msg -> gone for anon', delm.status < 300 && after.status === 404, `${delm.status}/${after.status}`)
}

// ---- 5. threads ----
{
  const th = await req('GET', '/threads')
  const t = th.json?.items ?? th.json
  const multi = Array.isArray(t) ? t.filter(x => (x.messageIds?.length ?? x.count ?? x.messages?.length ?? 0) > 1) : []
  ok('threads endpoint multi-member groups', th.status === 200 && Array.isArray(t) && multi.length > 0, `total groups=${t?.length} multi=${multi.length} shape=${JSON.stringify(t?.[0])?.slice(0, 160)}`)
}

// ---- 6. filters CRUD (ConditionGroup w/ header + regex) ----
{
  const cg = {
    logic: 'ALL',
    conditions: [
      { field: { kind: 'header', name: 'X-Category' }, op: 'equals', value: 'billing' },
      { field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' },
    ],
  }
  ok('fixture ConditionGroup valid in shared schema', ConditionGroup.safeParse(cg).success)
  const cr = await req('POST', '/filters', { body: { order: 0, stop: false, match: cg, actions: [{ type: 'star' }, { type: 'markRead' }] } })
  const fv = MessageFilter.safeParse(cr.json)
  const fid = fv.success ? fv.data.id : null
  ok('create filter MessageFilter schema', fv.success, fv.success ? `id=${fid}` : JSON.stringify(cr.json)?.slice(0, 200))
  const list = await req('GET', '/filters')
  const arr = list.json?.items ?? list.json
  ok('list filters contains new', Array.isArray(arr) && arr.some(f => f.id === fid), `count=${arr?.length}`)
  const pa = await req('PATCH', `/filters/${fid}`, { body: { stop: true, order: 1 } })
  ok('patch filter stop/order', pa.status === 200 && (pa.json?.stop === true && pa.json?.order === 1), JSON.stringify(pa.json)?.slice(0, 150))
  const pm = await req('PATCH', `/filters/${fid}`, { body: { match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '^Payment' }] } } })
  ok('patch filter match (regex)', pm.status === 200 && pm.json?.match?.conditions?.[0]?.op === 'matches_regex', JSON.stringify(pm.json?.match)?.slice(0, 140))
  const run = await req('POST', '/filters/run', { body: {} })
  const starredAfter = await req('GET', '/messages?starred=true')
  ok('retroactive filters/run applies star action', run.status === 200 && (run.json?.applied ?? 0) >= 1 && starredAfter.json?.items?.some(m => /^Payment/i.test(m.subject)), `applied=${run.json?.applied} starred=${starredAfter.json?.total}`)
  const sresp = await req('GET', '/search?q=stripe')
  const sitems = sresp.json?.items ?? sresp.json
  ok('GET /search?q=stripe', sresp.status === 200 && Array.isArray(sitems) && sitems.length > 0, `n=${sitems?.length} shape=${JSON.stringify(sresp.json)?.slice(0, 120)}`)
  const bad = await req('POST', '/filters', { body: { order: 0, match: { logic: 'MAYBE', conditions: [] }, actions: [] } } )
  ok('bad filter body -> VALIDATION', bad.status === 400 && servedEnvelope(bad.json)?.code === 'VALIDATION', `${bad.status} ${servedEnvelope(bad.json)?.code}`)
  const del = await req('DELETE', `/filters/${fid}`)
  ok('delete filter', del.status < 300, del.status)
}

// ---- 7. rules admin CRUD + query-time evaluation ----
{
  const r = await req('GET', '/admin/rules', { token: ADMIN })
  const rv = Array.isArray(r.json) ? { success: true, data: r.json } : Array.isArray(r.json?.items) ? VisibilityRule.array().safeParse(r.json.items) : VisibilityRule.array().safeParse([])
  ok('admin rules list schema (admin token)', r.status === 200 && rv.success, `n=${rv.data?.length} ${JSON.stringify(r.json)?.slice(0, 140)}`)
  const anonRules = rv.data.filter(x => x.targets.some(t => t.kind === 'anonymous'))
  ok('seeded allow-all -> anonymous exists', anonRules.some(x => x.kind === 'allow'), JSON.stringify(anonRules.map(x => x.kind)))
  const before = await req('GET', '/messages?query=Payment')
  const nr = await req('POST', '/admin/rules', {
    token: ADMIN,
    body: { kind: 'deny', targets: [{ kind: 'anonymous' }], match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Payment' }] }, enabled: true },
  })
  const nv = VisibilityRule.safeParse(nr.json)
  ok('create deny rule VisibilityRule schema', nv.success, nv.success ? nr.json.id : JSON.stringify(nr.json)?.slice(0, 200))
  const after = await req('GET', '/messages?query=Payment')
  ok('deny rule query-time effect for anon', before.json.total > 0 && after.json.total < before.json.total, `${before.json.total} -> ${after.json.total}`)
  const hidId = before.json.items.find(m => /payment/i.test(m.subject))?.id
  if (hidId) {
    const asAnon = await req('GET', `/messages/${hidId}`)
    const asAdmin = await req('GET', `/messages/${hidId}`, { token: ADMIN })
    ok('hidden msg: anon denied, admin sees', asAnon.status >= 400 && asAdmin.status === 200, `anon=${asAnon.status}(${servedEnvelope(asAnon.json)?.code}) admin=${asAdmin.status}`)
  } else ok('hidden msg: anon denied, admin sees', false, 'no newsletter msg found before rule')
  const un = await req('GET', '/admin/rules/unmatched', { token: ADMIN })
  ok('rules/unmatched endpoint', un.status === 200, JSON.stringify(un.json)?.slice(0, 120))
  const dis = await req('PATCH', `/admin/rules/${nr.json?.id}`, { token: ADMIN, body: { enabled: false } })
  const after2 = await req('GET', '/messages?query=Payment')
  ok('disable rule restores anon visibility', dis.status === 200 && after2.json.total === before.json.total, `${after2.json.total} vs ${before.json.total}`)
  const del = await req('DELETE', `/admin/rules/${nr.json?.id}`, { token: ADMIN })
  ok('delete rule', del.status < 300, del.status)
  const anonRulesList = await req('GET', '/admin/rules')
  ok('admin rules without token rejected', anonRulesList.status === 401 || anonRulesList.status === 403, anonRulesList.status)
  const aliceRules = await req('GET', '/admin/rules', { token: aliceTok })
  ok('user token -> admin rules FORBIDDEN', aliceRules.status === 403, aliceRules.status)
}

// ---- 8. webhooks + deliveries + audit ----
{
  const wh = await req('POST', '/admin/webhooks', { token: ADMIN, body: { url: 'http://127.0.0.1:4099/hook', boundTarget: { kind: 'anonymous' }, attempts: 1, secret: 'criticsecret' } })
  const wid = wh.json?.id
  ok('create webhook', wh.status === 200 && !!wid, JSON.stringify(wh.json ?? wh.json)?.slice(0, 180))
  const badwh = await req('POST', '/admin/webhooks', { token: ADMIN, body: { url: 'ftp://x', boundTarget: { kind: 'anonymous' } } })
  ok('webhook bad url scheme -> VALIDATION', badwh.status === 400 && servedEnvelope(badwh.json)?.code === 'VALIDATION', `${badwh.status} ${servedEnvelope(badwh.json)?.code}`)
  const totalBefore = (await req('GET', '/messages?limit=1')).json?.total
  const ing = await req('POST', '/ingest/simulate', { token: ADMIN })
  const ingOk = ing.status === 200 && !!ing.json?.id
  const totalAfter = (await req('GET', '/messages?limit=1')).json?.total
  ok('dev ingest simulate -> new message visible', ingOk && totalAfter === totalBefore + 1, `id=${ing.json?.id} total ${totalBefore}->${totalAfter}`)
  await new Promise(r => setTimeout(r, 2500))
  const dl = await req('GET', `/admin/webhooks/${wid}/deliveries`, { token: ADMIN })
  const dlArr = dl.json?.items ?? dl.json
  ok('webhook deliveries logged', dl.status === 200 && Array.isArray(dlArr) && dlArr.length > 0, `n=${dlArr?.length} ${JSON.stringify(dlArr?.[0])?.slice(0, 160)}`)
  const probe = await req('GET', `/messages/${ing.json?.id}`)
  ok('ingested msg visible to anon detail', probe.status === 200, `${probe.status}`)
  await req('DELETE', `/admin/webhooks/${wid}`, { token: ADMIN })
  const al = await req('GET', '/admin/audit-log', { token: ADMIN })
  const alArr = al.json?.items ?? al.json
  ok('audit log records recent actions', Array.isArray(alArr) && alArr.some(e => /webhook\.create|rule\.create|user\.create|settings/.test(String(e.action))), `n=${alArr?.length} sample=${JSON.stringify(alArr?.[0])?.slice(0, 140)}`)
}

// ---- 9. users/groups admin ----
{
  const us = await req('GET', '/admin/users', { token: ADMIN })
  const arr = us.json?.items ?? us.json
  const leaked = Array.isArray(arr) && arr.some(u => 'password' in u)
  ok('admin users list, no password leak', us.status === 200 && Array.isArray(arr) && !leaked, `n=${arr?.length} leaked=${leaked} sample=${JSON.stringify(arr?.[0])?.slice(0, 140)}`)
  const cu = await req('POST', '/admin/users', { token: ADMIN, body: { email: 'critic@acme.dev', password: 'criticpass1', name: 'Critic U' } })
  const cuid = cu.json?.id
  ok('create user', cu.status === 200 && !!cuid, JSON.stringify(cu.json)?.slice(0, 140))
  const shortpw = await req('POST', '/admin/users', { token: ADMIN, body: { email: 'x@y.dev', password: 'short' } })
  ok('short pw -> VALIDATION', shortpw.status === 400 && servedEnvelope(shortpw.json)?.code === 'VALIDATION', `${shortpw.status}`)
  if (cuid) {
    const lg = await req('POST', '/auth/login', { body: { email: 'critic@acme.dev', password: 'criticpass1' } })
    ok('new user can login', lg.status === 200 && !!lg.json?.accessToken, lg.status)
    const dis = await req('PATCH', `/admin/users/${cuid}`, { token: ADMIN, body: { enabled: false } })
    const lg2 = await req('POST', '/auth/login', { body: { email: 'critic@acme.dev', password: 'criticpass1' } })
    ok('disabled user login rejected', dis.status === 200 && lg2.status >= 400, `patch=${dis.status} login=${lg2.status}`)
    await req('DELETE', `/admin/users/${cuid}`, { token: ADMIN })
  }
  const gr = await req('GET', '/admin/groups', { token: ADMIN })
  ok('groups list', gr.status === 200 && Array.isArray(gr.json?.items ?? gr.json), JSON.stringify(gr.json)?.slice(0, 120))
}

// ---- 10. settings + prefs ----
{
  const gs = await req('GET', '/admin/settings', { token: ADMIN })
  ok('admin settings get', gs.status === 200, JSON.stringify(gs.json)?.slice(0, 180))
  const before = await req('GET', '/messages')
  const p1 = await req('PATCH', '/admin/settings', { token: ADMIN, body: { anonymousVisibility: 'restricted' } })
  const mid = await req('GET', '/messages')
  const p2 = await req('PATCH', '/admin/settings', { token: ADMIN, body: { anonymousVisibility: 'allow_all' } })
  const after = await req('GET', '/messages')
  ok('settings restrict -> anon count drops, restore', p1.status === 200 && mid.json?.total < before.json?.total && after.json?.total === before.json?.total, `${before.json?.total} -> ${mid.json?.total} -> ${after.json?.total}`)
  const pf = await req('GET', '/me/prefs', { token: ADMIN })
  const pp = await req('PATCH', '/me/prefs', { token: ADMIN, body: { theme: 'dark', shortcutsEnabled: false } })
  const pf2 = await req('GET', '/me/prefs', { token: ADMIN })
  ok('me/prefs patch theme/shortcuts', pf.status === 200 && pp.status === 200 && pf2.json?.theme === 'dark' && pf2.json?.shortcutsEnabled === false, `get=${JSON.stringify(pf.json)?.slice(0, 140)} after=${JSON.stringify(pf2.json)?.slice(0, 140)}`)
  await req('PATCH', '/me/prefs', { token: ADMIN, body: { theme: 'system', shortcutsEnabled: true } })
  const sp = AdminSettingsPatch.safeParse({ retention: { ttlSeconds: 3600 } })
  ok('AdminSettingsPatch retention accepted by schema', sp.success)
}

// ---- 11. reset dev state for later UI pass ----
{
  const fr = await req('POST', '/admin/dev/fresh', { token: ADMIN })
  ok('dev/fresh reseeds', fr.status === 200, JSON.stringify(fr.json)?.slice(0, 120))
}

const fails = results.filter(r => !r.pass)
console.log(JSON.stringify({ total: results.length, pass: results.length - fails.length, fail: fails.length, results }, null, 1))
