// Phase 3: ingest 60 fixture messages via SMTP (unique subjects)
import { smtpSend, writeResult } from './lib.mjs'
const R = { ts: new Date().toISOString(), sends: [], }
let ok = 0
for (let i = 1; i <= 60; i++) {
  const data = [
    'From: sender@fixture.test',
    'To: inbox@local.test',
    `Subject: PAGE-fixture-${String(i).padStart(2, '0')}`,
    `Message-ID: <page-${i}@fixture.test>`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    `Fixture body number ${i}.`,
  ].join('\r\n')
  const res = await smtpSend({ data, size: Buffer.byteLength(data) })
  if (res.finalCode === 250) ok++
  else R.sends.push({ i, res })
}
R.accepted = ok
R.pass = ok === 60
writeResult('03-fixture-ingest.json', R)
console.log('accepted', ok)
