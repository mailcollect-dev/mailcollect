// Seeds 5 messages into the live backend's SMTP listener (127.0.0.1:11031)
// over a raw socket using the docs/reports/pkg/smtp-smoke.mjs state-machine
// pattern (line queue, never drop buffered lines). Subjects carry "liveseed".
import net from 'node:net'

function sendMail(port, bodyLines) {
  return new Promise((resolve, reject) => {
    const steps = [
      'EHLO livespot.check',
      'MAIL FROM:<seeder@livespot.check>',
      'RCPT TO:<box@mailcollect.test>',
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
        if (/^\d{3}-/.test(line)) continue // multiline reply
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

const mail = (n) => [
  'From: seeder@livespot.check',
  'To: box@mailcollect.test',
  `Subject: liveseed report ${n}`,
  `Date: Mon, 14 Dec 2026 09:0${n}:00 +0000`,
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  `Live check body number ${n}.`,
]

for (let n = 1; n <= 5; n++) {
  await sendMail(11031, mail(n))
  console.log(`seeded liveseed report ${n}`)
}
console.log('SEEDED 5 messages over SMTP')
