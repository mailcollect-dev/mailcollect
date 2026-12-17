// SMTP-seed the multi-user corpus on :11032. Prints nothing fancy; ids are read later via API.
import net from 'node:net'
import { SMTP_PORT } from './secrets.mjs'
function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', bodyLines.join('\r\n') + '\r\n.', 'QUIT']
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = '', i = -1, done = false
    s.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\r\n'); buf = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        if (/^\d{3}-/.test(line)) continue
        if (/^[45]/.test(line)) { s.destroy(); reject(new Error('SMTP replied: ' + line)); return }
        const next = steps[++i]
        if (next === undefined) { if (!done) { done = true; s.end(); resolve() } return }
        s.write(next + '\r\n')
      }
    })
    s.on('close', () => (done ? undefined : (done = true, resolve())))
    s.on('error', reject)
  })
}
const M = [
  ['To: u2@mc.test', 'Subject: u2-only memo for alpha', 'Message-ID: <critic-m1@seed.test>', 'Date: Mon, 14 Dec 2026 10:01:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U2BODY-77 exclusive memo content'],
  ['To: u3@mc.test', 'Subject: u3-only memo for beta', 'Message-ID: <critic-m2@seed.test>', 'Date: Mon, 14 Dec 2026 10:02:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'U3BODY-77 exclusive memo content'],
  ['To: team@mc.test', 'Subject: team bulletin weekly digest', 'Message-ID: <critic-m3@seed.test>', 'Date: Mon, 14 Dec 2026 10:03:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'TEAMBULLETIN-77 shared digest'],
  ['To: ops@mc.test', 'Subject: topsecret operation notes', 'Message-ID: <critic-m4@seed.test>', 'Date: Mon, 14 Dec 2026 10:04:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'TOPSECRET-77 admin-only content'],
  ['To: pub@mc.test', 'Subject: public notice for anonymous', 'Message-ID: <critic-m5@seed.test>', 'Date: Mon, 14 Dec 2026 10:05:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'ANONPUB-77 public notice'],
]
for (let i = 0; i < M.length; i++) { await sendMail(SMTP_PORT, M[i]); console.log('seeded M' + (i + 1)) }
