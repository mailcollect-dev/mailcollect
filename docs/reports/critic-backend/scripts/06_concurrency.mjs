// Phase 6: 50 parallel SMTP writers -> all rows present, no crash
import { smtpConnect, writeResult, httpReq } from './lib.mjs'
import fs from 'node:fs'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString() }

async function sendOne(i) {
  try {
    const { s } = await smtpConnect()
    await s.cmd('EHLO conc', 8_000)
    const data = ['From: conc@load.test', 'To: inbox@local.test', `Subject: CONC-${String(i).padStart(2, '0')}`, `Message-ID: <conc-${i}@load.test>`, 'Content-Type: text/plain', '', `parallel body ${i}`].join('\r\n')
    await s.cmd(`MAIL FROM:<conc@load.test> SIZE=${Buffer.byteLength(data)}`, 8_000)
    await s.cmd('RCPT TO:<inbox@local.test>', 8_000)
    await s.cmd('DATA', 8_000)
    s.writeRaw(data + '\r\n.\r\n')
    const fin = await s.readResponse(20_000)
    s.cmd('QUIT', 2_000).catch(() => {})
    setTimeout(() => s.close(), 200)
    return fin.code
  } catch (err) {
    return { error: String(err) }
  }
}
const codes = await Promise.all(Array.from({ length: 50 }, (_, i) => sendOne(i + 1)))
const accepted = codes.filter((c) => c === 250).length
R.codes = { accepted, other: codes.filter((c) => c !== 250) }
// give the ingest pipeline a moment, then verify via REST
await new Promise((r) => setTimeout(r, 1500))
const res = await httpReq('GET', '/api/v1/messages?subject=CONC-&limit=200', { token: sess.mcToken })
const ids = new Set((res.json?.items ?? []).map((m) => m.id))
const hz = await httpReq('GET', '/healthz')
R.listTotal = res.json?.total
R.distinctIds = ids.size
R.healthAfter = hz.status
R.pass = accepted === 50 && res.json?.total === 50 && ids.size === 50 && hz.json?.ok === true
writeResult('06-concurrency.json', R)
console.log('concurrency', { accepted, total: R.listTotal, distinct: R.distinctIds, pass: R.pass })
