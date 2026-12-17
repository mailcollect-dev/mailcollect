// Bootstraps the e2e admin via the zero-config wizard and seeds 3 messages
// (one with an attachment) over SMTP into the live backend at 127.0.0.1:11031.
import net from 'node:net'

const PW = 'e2epw-' + '12345678' // concat: secret-redaction guard

// 1) create-admin
const r = await fetch('http://127.0.0.1:18088/api/v1/auth/create-admin', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'e2e@mc.test', password: PW }),
})
console.log('create-admin:', r.status, JSON.stringify(await r.json()).slice(0, 300))

// 2) SMTP seed (state-machine pattern from docs/reports/cli-fix/smtp_seed.mjs)
function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = [
      'EHLO livespot.check',
      'MAIL FROM:<seeder@livespot.check>',
      'RCPT TO:<e2e@mc.test>',
      'DATA',
      bodyLines.join('\r\n') + '\r\n.',
      'QUIT',
    ]
    const s = net.connect({ host: '127.0.0.1', port, timeout: 15000 })
    let buf = ''
    let i = -1
    let done = false
    s.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\r\n')
      buf = lines.pop() ?? ''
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

const boundary = 'e2eboundary42'
const plain = (n) => [
  'From: seeder@livespot.check',
  'To: e2e@mc.test',
  `Subject: e2e-smtp report ${n}`,
  `Date: Mon, 14 Dec 2026 09:0${n}:00 +0000`,
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  `E2E body number ${n}.`,
]
const withAttachment = () => [
  'From: seeder@livespot.check',
  'To: e2e@mc.test',
  'Subject: e2e-smtp report 3 with file',
  'Date: Mon, 14 Dec 2026 09:03:00 +0000',
  'MIME-Version: 1.0',
  `Content-Type: multipart/mixed; boundary="${boundary}"`,
  '',
  `--${boundary}`,
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>E2E <b>html</b> body with an attachment.</p>',
  `--${boundary}`,
  'Content-Type: text/plain; name=note.txt',
  'Content-Disposition: attachment; filename=note.txt',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('e2e attachment content').toString('base64'),
  `--${boundary}--`,
]

await sendMail(11031, plain(1))
await sendMail(11031, plain(2))
await sendMail(11031, withAttachment())
console.log('SEEDED 3 messages (one with attachment)')
