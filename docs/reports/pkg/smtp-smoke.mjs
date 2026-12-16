// Local mirror of the CI docker-smoke SMTP step: send via 11025, assert
// visible via anonymous GET 18080/api/v1/messages. Run while mc-test runs.
import net from 'node:net'
const subject = 'local-smoke-' + Date.now()
const steps = [
  'EHLO local-smoke',
  'MAIL FROM:<smoke@mailcollect.dev>',
  'RCPT TO:<caught@mailcollect.dev>',
  'DATA',
  'From: Smoke <smoke@mailcollect.dev>\r\n' +
  'To: caught@mailcollect.dev\r\n' +
  `Subject: ${subject}\r\n\r\n` +
  'hello from the local docker smoke test\r\n.',
  'QUIT',
]
await new Promise((resolve, reject) => {
  const s = net.connect({ host: '127.0.0.1', port: 11025, timeout: 15000 })
  let buf = ''
  let i = -1
  s.on('data', (d) => {
    buf += d.toString()
    const lines = buf.split('\r\n')
    buf = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      console.log('< ' + line)
      if (/^\d{3}-/.test(line)) continue // multiline reply, wait for final "NNN " line
      if (/^[45]/.test(line)) { s.destroy(); reject(new Error('SMTP server replied: ' + line)); return }
      const next = steps[++i]
      if (next === undefined) { s.end(); resolve(); return }
      s.write(next + '\r\n')
    }
  })
  s.on('close', resolve)
  s.on('error', reject)
})
let found = false
for (let attempt = 0; attempt < 15 && !found; attempt++) {
  const res = await fetch('http://127.0.0.1:18080/api/v1/messages')
  if (res.ok) {
    const body = await res.json()
    found = JSON.stringify(body).includes(subject)
  }
  if (!found) await new Promise((r) => setTimeout(r, 1000))
}
if (!found) { console.error('smoke message not visible via API'); process.exit(1) }
console.log('SMTP smoke OK: "' + subject + '" ingested and visible via /api/v1/messages')
