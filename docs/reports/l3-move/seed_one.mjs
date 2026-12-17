// Seeds exactly 1 message (Subject: 'l3-move-target') into the live backend's
// SMTP listener 127.0.0.1:11031 (docs/reports/cli-fix/smtp_seed.mjs pattern).
import net from 'node:net'

const steps = [
  'EHLO l3move.check',
  'MAIL FROM:<seeder@l3move.check>',
  'RCPT TO:<e3@mc.test>',
  'DATA',
  [
    'From: seeder@l3move.check',
    'To: e3@mc.test',
    'Subject: l3-move-target',
    'Date: Thu, 17 Dec 2026 10:00:00 +0000',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The message the L3 proxy-mode move test acts on.',
  ].join('\r\n') + '\r\n.',
  'QUIT',
]

const s = net.connect({ host: '127.0.0.1', port: 11031, timeout: 15000 })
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
    if (/^[45]/.test(line)) { s.destroy(); console.error('SMTP replied: ' + line); process.exit(1) }
    const next = steps[++i]
    if (next === undefined) { if (!done) { done = true; s.end(); console.log('SEEDED 1 message (l3-move-target)') } return }
    s.write(next + '\r\n')
  }
})
s.on('close', () => { if (!done) { done = true; console.log('SEEDED 1 message (l3-move-target)') } })
s.on('error', e => { console.error('SMTP error', e); process.exit(1) })
