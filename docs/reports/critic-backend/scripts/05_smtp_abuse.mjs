// Phase 5: SMTP abuse — RFC2047, 8-bit MIME, missing/dup Message-IDs, oversize
// (declared + undeclared, nothing stored), 101 recipients (452), broken MIME
// (no crash), traversal attachment filenames (disk check).
import { smtpSend, httpReq, writeResult, DATA_DIR } from './lib.mjs'
import fs from 'node:fs'
import path from 'node:path'
const sess = JSON.parse(fs.readFileSync('C:/Users/mauro/projects/mailcollect/.critic-be/session.json', 'utf8'))
const R = { ts: new Date().toISOString(), checks: {} }
const add = (n, v) => { R.checks[n] = v; console.log(n.padEnd(30), v.pass === undefined ? JSON.stringify(v).slice(0, 90) : (v.pass ? 'PASS' : 'FAIL ' + JSON.stringify(v).slice(0, 140))) }

async function listCount(subject) {
  const res = await httpReq('GET', `/api/v1/messages?subject=${encodeURIComponent(subject)}&limit=200`, { token: sess.mcToken })
  return { total: res.json?.total, items: res.json?.items, status: res.status }
}
function walkFiles(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'docs' || e.name === '.critic-be') continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walkFiles(p))
    else out.push(p)
  }
  return out
}
function walkData(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walkData(p))
    else out.push(p)
  }
  return out
}

// 1. RFC2047 encoded subject
const rfc2047 = [
  'From: enc@abuse.test', 'To: inbox@local.test',
  'Subject: =?utf-8?B?VVLDvG5pY29kZSBUZXN0IPCfkk4=?=',
  'Message-ID: <rfc2047-1@abuse.test>',
  'Content-Type: text/plain; charset=utf-8', '', 'body',
].join('\r\n')
const s1 = await smtpSend({ data: rfc2047, size: Buffer.byteLength(rfc2047) })
const c1 = await listCount('Ünicode Test')
add('rfc2047_subject', { pass: s1.finalCode === 250 && c1.total === 1 && c1.items?.[0]?.subject === 'Ünicode Test 🔍', smtp: s1.finalCode, seen: c1.items?.[0]?.subject })

// 2. 8-bit MIME raw utf-8
const eightBit = [
  'From: 8bit@abuse.test', 'To: inbox@local.test',
  'Subject: 8bit-ünïcödé-subject',
  'Message-ID: <8bit-1@abuse.test>',
  'Content-Type: text/plain; charset=utf-8', '', 'raw 8-bit body: café ☕ naïve',
].join('\r\n')
const s2 = await smtpSend({ data: eightBit, size: Buffer.byteLength(eightBit) })
const c2 = await listCount('8bit-ünïcödé')
add('8bit_mime', { pass: s2.finalCode === 250 && c2.total === 1, smtp: s2.finalCode, total: c2.total })

// 3. missing Message-ID -> generated, angle-bracket
const noMid = ['From: nomid@abuse.test', 'To: inbox@local.test', 'Subject: NO-MID-ONE', 'Content-Type: text/plain', '', 'no message id here'].join('\r\n')
const s3 = await smtpSend({ data: noMid, size: Buffer.byteLength(noMid) })
const c3 = await listCount('NO-MID-ONE')
const mid = c3.items?.[0]?.id ? (await httpReq('GET', `/api/v1/messages/${c3.items[0].id}`, { token: sess.mcToken })).json?.messageId : null
add('generated_message_id', { pass: s3.finalCode === 250 && typeof mid === 'string' && mid.startsWith('<') && mid.endsWith('>') && mid.length > 10, smtp: s3.finalCode, messageId: mid })

// 4. duplicate Message-ID -> 2 separate rows
const dup = ['From: dup@abuse.test', 'To: inbox@local.test', 'Subject: DUP-MID-X', 'Message-ID: <dup-identical@abuse.test>', 'Content-Type: text/plain', '', 'dup payload A'].join('\r\n')
const d1 = await smtpSend({ data: dup, size: Buffer.byteLength(dup) })
const d2 = await smtpSend({ data: dup, size: Buffer.byteLength(dup) })
const c4 = await listCount('DUP-MID-X')
add('duplicate_message_id_2rows', { pass: d1.finalCode === 250 && d2.finalCode === 250 && c4.total === 2 && c4.items[0].id !== c4.items[1].id, smtps: [d1.finalCode, d2.finalCode], total: c4.total })

// 5a. oversize WITH declared SIZE -> 552 at MAIL FROM
const oversizeBody = 'X'.repeat(200_000)
const oData = ['From: big@abuse.test', 'To: inbox@local.test', 'Subject: OVERSIZE-DECLARED', 'Message-ID: <big-1@abuse.test>', 'Content-Type: text/plain', '', oversizeBody].join('\r\n')
const so1 = await smtpSend({ data: oData, size: Buffer.byteLength(oData) })
add('oversize_declared_552', { pass: so1.responses?.mail?.code === 552, mailCode: so1.responses?.mail?.code, mailText: so1.responses?.mail?.text })

// 5b. oversize WITHOUT SIZE -> 552 after DATA, NOTHING stored
const filesBefore = fs.readdirSync(path.join(DATA_DIR)).length
const oData2 = ['From: big@abuse.test', 'To: inbox@local.test', 'Subject: OVERSIZE-UNDECLARED', 'Message-ID: <big-2@abuse.test>', 'Content-Type: text/plain', '', oversizeBody].join('\r\n')
const so2 = await smtpSend({ data: oData2 }) // no SIZE declared
const c5 = await listCount('OVERSIZE-UNDECLARED')
add('oversize_undeclared_552', { pass: so2.finalCode === 552, final: so2.responses?.final?.text?.slice(0, 80), finalCode: so2.finalCode })
add('oversize_nothing_stored', { pass: c5.total === 0, total: c5.total })

// 6. 101 recipients -> 452 at maxRecipients(100)
const rcpts = Array.from({ length: 101 }, (_, i) => `r${i}@many.test`)
const manyData = ['From: many@abuse.test', 'To: bulk@abuse.test', 'Subject: MANY-RCPT', 'Message-ID: <many-1@abuse.test>', 'Content-Type: text/plain', '', 'bulk'].join('\r\n')
const sm = await smtpSend({ rcpt: rcpts, data: manyData, size: Buffer.byteLength(manyData) })
const rcptCodes = (sm.responses?.rcpts ?? []).map((r) => r.code)
const first452 = rcptCodes.findIndex((c) => c === 452)
add('max_recipients_452', { pass: rcptCodes.length >= 101 && first452 === 100 && rcptCodes.slice(0, 100).every((c) => c === 250), rcptCount: rcptCodes.length, first452Index: first452 })

// 7. broken MIME battery — server must not crash, must answer something sane
const broken = {
  unclosed_multipart: ['From: broken@abuse.test', 'To: inbox@local.test', 'Subject: BROKEN-1', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="XX"', '', '--XX', 'Content-Type: text/plain', '', 'never closed'].join('\r\n'),
  bad_charset_header: ['From: broken@abuse.test', 'To: inbox@local.test', 'Subject: =?weird-charset-xyz?Q?=C3=BC?= BROKEN-2', 'Message-ID: <brk-2@abuse.test>', 'Content-Type: text/plain', '', 'x'].join('\r\n'),
  truncated_multipart: ['From: broken@abuse.test', 'To: inbox@local.test', 'Subject: BROKEN-3', 'Content-Type: multipart/mixed; boundary=Q', ''].join('\r\n'),
  weird_base64: ['From: broken@abuse.test', 'To: inbox@local.test', 'Subject: BROKEN-4', 'Message-ID: <brk-4@abuse.test>', 'Content-Type: text/plain; charset=ascii', 'Content-Transfer-Encoding: base64', '', '!!!not@@base64===%%%%'].join('\r\n'),
  many_headers: ['From: broken@abuse.test', 'To: inbox@local.test', 'Subject: BROKEN-5', 'Message-ID: <brk-5@abuse.test>', ...Array.from({ length: 2000 }, (_, i) => `X-Dup-${i}: value-${i}`), 'Content-Type: text/plain', '', 'header flood'].join('\r\n'),
}
let brokenOk = 0
R.brokenResults = {}
for (const [name, data] of Object.entries(broken)) {
  const res = await smtpSend({ data })
  R.brokenResults[name] = { finalCode: res.finalCode, resp: res.responses?.final?.text?.slice(0, 100) }
  if (res.finalCode >= 200 && res.finalCode < 600 && res.finalCode !== 0) brokenOk++
}
const aliveAfterBroken = await httpReq('GET', '/healthz')
const followup = ['From: ok@abuse.test', 'To: inbox@local.test', 'Subject: AFTER-BROKEN-OK', 'Message-ID: <after-brk@abuse.test>', 'Content-Type: text/plain', '', 'still alive'].join('\r\n')
const sf = await smtpSend({ data: followup, size: Buffer.byteLength(followup) })
add('broken_mime_contained', { pass: brokenOk === Object.keys(broken).length && aliveAfterBroken.json?.ok === true && sf.finalCode === 250, brokenOk, alive: aliveAfterBroken.status, followup: sf.finalCode })

// 8. traversal attachment filename -> stored safely, nothing outside dataDir
const repoRoot = 'C:/Users/mauro/projects/mailcollect'
const outsideBefore = walkFiles(repoRoot).filter((f) => /evil\.txt|pwned/i.test(f)).length
const traversal = [
  'From: evil@abuse.test', 'To: inbox@local.test', 'Subject: TRAVERSAL-ATTACK',
  'Message-ID: <trav-1@abuse.test>', 'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="BOUND"', '',
  '--BOUND', 'Content-Type: text/plain', '', 'payload with evil attachment',
  '--BOUND',
  'Content-Type: application/octet-stream',
  'Content-Transfer-Encoding: base64',
  'Content-Disposition: attachment; filename="../../../../evil.txt"', '',
  'cHduZWQtYXR0YWNobWVudC1jb250ZW50',
  '--BOUND--', '',
].join('\r\n')
const st = await smtpSend({ data: traversal, size: Buffer.byteLength(traversal) })
const c8 = await listCount('TRAVERSAL-ATTACK')
const msgId = c8.items?.[0]?.id
const detail = msgId ? (await httpReq('GET', `/api/v1/messages/${msgId}`, { token: sess.mcToken })).json : null
const att = detail?.attachments?.[0]
const dl = att ? await httpReq('GET', `/api/v1/messages/${msgId}/attachments/${att.id}`, { token: sess.mcToken }) : { status: 0 }
const outsideAfter = walkFiles(repoRoot).filter((f) => /evil\.txt|pwned/i.test(f)).length
const dataFiles = walkData(path.join(DATA_DIR))
const attFiles = dataFiles.filter((f) => f.includes(`${path.sep}att${path.sep}`))
const attNamesClean = attFiles.every((f) => /^[0-9a-f]{64}$/.test(path.basename(f)) || /^[0-9a-f]{2}$/.test(path.basename(f)))
const dataOutside = dataFiles.every((f) => path.resolve(f).startsWith(path.resolve(DATA_DIR)))
add('traversal_attachment_safe', {
  pass: st.finalCode === 250 && c8.total === 1 && dl.status === 200 && dl.text === 'pwned-attachment-content' && outsideAfter === outsideBefore && attNamesClean && dataOutside,
  smtp: st.finalCode, storedFilename: att?.filename, downloadStatus: dl.status,
  contentDisposition: dl.headers?.['content-disposition'], outsideEvilFiles: outsideAfter - outsideBefore, attPathsClean: attNamesClean, allInsideDataDir: dataOutside,
})

const fails = Object.entries(R.checks).filter(([, c]) => c.pass === false).map(([n]) => n)
R.summary = { total: Object.keys(R.checks).length, failed: fails.length, failedNames: fails }
writeResult('05-smtp-abuse.json', R)
