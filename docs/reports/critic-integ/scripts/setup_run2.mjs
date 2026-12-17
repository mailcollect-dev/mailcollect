// Run-2 setup: admin wizard, users, group, visibility rules, webhook, seeds.
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import net from 'node:net'
import { APP, BACKEND, ADMIN_EMAIL, ADMIN_PW, USER_PW, SMTP_PORT } from './secrets.mjs'
const results = []
function check(n, ok, ev) { results.push({ name: n, ok, evidence: String(ev ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ev ? '  — ' + String(ev).slice(0, 160) : ''}`) }
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
for (let i = 0; i < 30; i++) { try { if ((await fetch(`${BACKEND}/healthz`)).ok) break } catch {} await sleep(1500) }
const st = await (await fetch(`${APP}/api/v1/auth/setup-status`)).json()
check('setup-status needsSetup + proxyMode flag present', st.needsSetup === true && 'proxyMode' in st, JSON.stringify(st))
const ca = await fetch(`${APP}/api/v1/auth/create-admin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW, name: 'Critic Admin' }) })
check('create-admin 201', ca.status === 201, ca.status)
const lg = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }) })
const ck = lg.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
const H = { cookie: ck, 'content-type': 'application/json' }
const u2 = await (await fetch(`${APP}/api/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email: 'u2@mc.test', password: USER_PW, name: 'Uma Two' }) })).json()
const u3 = await (await fetch(`${APP}/api/v1/admin/users`, { method: 'POST', headers: H, body: JSON.stringify({ email: 'u3@mc.test', password: USER_PW, name: 'Uma Three' }) })).json()
check('users u2,u3 created', !!u2.id && !!u3.id, `${u2.id} ${u3.id}`)
const grp = await (await fetch(`${APP}/api/v1/admin/groups`, { method: 'POST', headers: H, body: JSON.stringify({ name: 'critic-team', memberIds: [u2.id, u3.id] }) })).json()
check('group critic-team', !!grp.id, grp.id)
const rules = [
  { name: 'u2-allow', kind: 'allow', targets: [{ kind: 'user', userId: u2.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'u2-only' }] } },
  { name: 'u3-allow', kind: 'allow', targets: [{ kind: 'user', userId: u3.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'u3-only' }] } },
  { name: 'team-allow', kind: 'allow', targets: [{ kind: 'group', groupId: grp.id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'to' }, op: 'contains', value: 'team@mc.test' }] } },
  { name: 'anon-allow', kind: 'allow', targets: [{ kind: 'anonymous' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'public notice' }] } },
]
for (const r of rules) {
  const res = await fetch(`${APP}/api/v1/admin/rules`, { method: 'POST', headers: H, body: JSON.stringify(r) })
  check(`rule ${r.name}`, res.status === 201, res.status)
}
const wh = await (await fetch(`${APP}/api/v1/admin/webhooks`, { method: 'POST', headers: H, body: JSON.stringify({ url: 'http://127.0.0.1:18090/hook', secret: 'critic-wh-secret', boundTarget: { kind: 'user', userId: u2.id } }) })).json()
check('webhook -> sink (binding u2)', !!wh.id, JSON.stringify({ id: wh.id, binding: wh.binding, hasSecret: wh.hasSecret, maxAttempts: wh.maxAttempts }))
const wh2 = await (await fetch(`${APP}/api/v1/admin/webhooks`, { method: 'POST', headers: H, body: JSON.stringify({ url: 'http://127.0.0.1:18090/hook2', secret: 'critic-wh-secret2', boundTarget: { kind: 'anonymous' } }) })).json()
check('webhook2 -> sink bound anonymous', !!wh2.id, JSON.stringify({ id: wh2.id, binding: wh2.binding }))
const setp = await fetch(`${APP}/api/v1/admin/settings`, { method: 'PATCH', headers: H, body: JSON.stringify({ anonymousVisibility: 'restricted' }) })
check('anonymousVisibility=restricted via contract PATCH', setp.status === 200, JSON.stringify(await setp.json()))
function sendMail(lines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', lines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port: SMTP_PORT, timeout: 15000 })
    let buf = '', i = -1, done = false
    s.on('data', (d) => {
      buf += d.toString()
      const ls = buf.split('\r\n'); buf = ls.pop() ?? ''
      for (const l of ls) {
        if (!l || /^\d{3}-/.test(l)) continue
        if (/^[45]/.test(l)) { s.destroy(); reject(new Error('SMTP: ' + l)); return }
        const nx = steps[++i]
        if (nx === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(nx + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}
for (const s of [
  ['To: u2@mc.test', 'Subject: u2-only memo for alpha', 'Message-ID: <r2-m1@seed.test>', 'Date: Mon, 14 Dec 2026 10:01:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U2BODY-77 exclusive memo content'],
  ['To: u3@mc.test', 'Subject: u3-only memo for beta', 'Message-ID: <r2-m2@seed.test>', 'Date: Mon, 14 Dec 2026 10:02:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U3BODY-88 exclusive memo content'],
  ['To: team@mc.test', 'Subject: team bulletin weekly digest', 'Message-ID: <r2-m3@seed.test>', 'Date: Mon, 14 Dec 2026 10:03:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'team digest body'],
  ['To: e1@mc.test', 'Subject: topsecret operation notes', 'Message-ID: <r2-m4@seed.test>', 'Date: Mon, 14 Dec 2026 10:04:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'admin only body'],
  ['To: box@mailcollect.test', 'Subject: public notice for anonymous', 'Message-ID: <r2-m5@seed.test>', 'Date: Mon, 14 Dec 2026 10:05:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'anon visible body'],
]) { await sendMail(s) }
check('5 seeds sent', true)
const ml = await (await fetch(`${APP}/api/v1/messages?limit=50`, { headers: ck ? { cookie: ck } : {} })).json()
check('admin sees all 5 after rules', (ml.items ?? []).length >= 5, 'admin count=' + (ml.items ?? []).length)
writeFileSync('../state.json', JSON.stringify({ e1Id: lg.headers.get('x-user-id') ?? 'admin', users: [u2, u3], u2Id: u2.id, u3Id: u3.id, teamId: grp.id, webhookId: wh.id }, null, 1))
writeFileSync('../wire-setup-run2.json', JSON.stringify(results, null, 1))
