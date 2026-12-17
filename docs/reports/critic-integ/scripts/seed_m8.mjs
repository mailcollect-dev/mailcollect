// Seed M8 (for the CLI wait test).
import net from 'node:net'
const lines = ['To: team@mc.test', 'Subject: team bulletin eighth edition', 'Message-ID: <critic-m8@seed.test>', 'Date: Mon, 14 Dec 2026 13:00:00 +0000', 'Content-Type: text/plain; charset=utf-8', '', 'M8 for cli wait']
const steps = ['EHLO critic.seed', 'MAIL FROM:<seeder@critic.test>', 'RCPT TO:<box@mailcollect.test>', 'DATA', lines.join('\r\n') + '\r\n.', 'QUIT']
const s = net.connect({ host: '127.0.0.1', port: 11032, timeout: 15000 })
let buf = '', i = -1, done = false
s.on('data', (d) => {
  buf += d.toString()
  const ls = buf.split('\r\n'); buf = ls.pop() ?? ''
  for (const l of ls) {
    if (!l || /^\d{3}-/.test(l)) continue
    if (/^[45]/.test(l)) { s.destroy(); process.exit(1) }
    const nx = steps[++i]
    if (nx === undefined) { if (!done) { done = true; s.end() } return }
    s.write(nx + '\r\n')
  }
})
s.on('close', () => console.log('M8 seeded'))
s.on('error', (e) => { console.error(String(e)); process.exit(1) })
