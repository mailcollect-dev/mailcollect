// Fix run-2 setup: rules use {kind} not {effect}; resend seeds so ingest-time
// membership picks them up.
import net from 'node:net'
import { APP, ADMIN_EMAIL, ADMIN_PW, SMTP_PORT } from './secrets.mjs'
const state = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('../state.json', 'utf8')))
const lg = await fetch(`${APP}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }) })
const ck = lg.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
const H = { cookie: ck, 'content-type': 'application/json' }
const rules = [
  { name: 'u2-allow', kind: 'allow', targets: [{ kind: 'user', userId: state.u2Id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'u2-only' }] }, enabled: true },
  { name: 'u3-allow', kind: 'allow', targets: [{ kind: 'user', userId: state.u3Id }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'u3-only' }] }, enabled: true },
  { name: 'team-allow', kind: 'allow', targets: [{ kind: 'group', groupId: state.teamId }], match: { logic: 'ALL', conditions: [{ field: { kind: 'to' }, op: 'contains', value: 'team@mc.test' }] }, enabled: true },
  { name: 'anon-allow', kind: 'allow', targets: [{ kind: 'anonymous' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'public notice' }] }, enabled: true },
]
for (const r of rules) {
  const res = await fetch(`${APP}/api/v1/admin/rules`, { method: 'POST', headers: H, body: JSON.stringify(r) })
  console.log(`${r.name}: ${res.status}`)
}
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
  ['To: u2@mc.test', 'Subject: u2-only memo for alpha', 'Message-ID: <r2b-m1@seed.test>', 'Date: Mon, 14 Dec 2026 10:01:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U2BODY-77 exclusive memo content'],
  ['To: u3@mc.test', 'Subject: u3-only memo for beta', 'Message-ID: <r2b-m2@seed.test>', 'Date: Mon, 14 Dec 2026 10:02:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U3BODY-88 exclusive memo content'],
  ['To: team@mc.test', 'Subject: team bulletin weekly digest', 'Message-ID: <r2b-m3@seed.test>', 'Date: Mon, 14 Dec 2026 10:03:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'team digest body'],
  ['To: e1@mc.test', 'Subject: topsecret operation notes', 'Message-ID: <r2b-m4@seed.test>', 'Date: Mon, 14 Dec 2026 10:04:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'admin only body'],
  ['To: box@mailcollect.test', 'Subject: public notice for anonymous', 'Message-ID: <r2b-m5@seed.test>', 'Date: Mon, 14 Dec 2026 10:05:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'anon visible body'],
]) { await sendMail(s); console.log('seeded:', s[1]) }
