// Group 2 (TOP edges) + Group 4 (session semantics + pipelining).
import { Pop3, login, parseResponse, splitLines, getRawBytes } from './lib.mjs'
import fs from 'node:fs'

const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const tok = await login(u.email, u.password, 18086)
const bySubject = Object.fromEntries(setup.aliceMsgs.map((m) => [m.subject, m]))
const checks = []
const chk = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

const c = new Pop3(1101)
await c.connect()
await c.takeQuiet(200, 3000)
await c.cmd(`USER ${u.email}`)
await c.cmd(`PASS ${u.password}`)
const uidl = parseResponse((await c.cmd('UIDL')).bytes)
const numById = {}
for (const l of splitLines(uidl.body)) { const m = l.toString().match(/^(\d+) (\S+)$/); if (m) numById[m[2]] = +m[1] }

// ---- TOP edges ----
const topMsg = bySubject['FORALICE-TOP-big'] // 50 body lines
const topN = numById[topMsg.id]
const tHuge = parseResponse((await c.cmd(`RETR ${topN}`, { maxMs: 15000 })).bytes)
const r999 = parseResponse((await c.cmd(`TOP ${topN} 999999`, { maxMs: 15000 })).bytes)
chk('TOP 999999 -> +OK', r999.first.startsWith('+OK'), r999.first)
chk('TOP 999999 framed (terminator present)', r999.sawTerminator, {})
chk('TOP999999 body == RETR body (both stuffed)', r999.body.equals(tHuge.body), { topLen: r999.body.length, retrLen: tHuge.body.length })

// TOP on message with 0 body lines: T5 nofinalNL has body 'line1\nline2' (2 lines) — need a 0-body msg.
// Use headers-only: none stored; emulate with TOP n=0 on any msg.
const t0 = parseResponse((await c.cmd(`TOP ${topN} 0`)).bytes)
chk('TOP 0 -> +OK headers only', t0.first.startsWith('+OK'), t0.first)
const t0Lines = splitLines(t0.body)
chk('TOP 0 body = headers + single blank line last', t0Lines.at(-1)?.length === 0 && t0Lines.slice(0, -1).every((l) => l.length > 0) && t0Lines.length === 5, { lines: t0Lines.length })

// TOP body line starting '.' must be STUFFED (RFC mandates for TOP)
const dsNum = numById[bySubject['FORALICE-T1 dotstorm'].id]
const tTop = parseResponse((await c.cmd(`TOP ${dsNum} 10`)).bytes)
const tTopLines = splitLines(tTop.body).map((b) => b.toString('latin1'))
chk('TOP stuffs lone-dot line -> ..', tTopLines.includes('..'), { tail: tTopLines.slice(-6) })
chk('TOP stuffs .tail-dot. -> ..tail-dot.', tTopLines.includes('..tail-dot.'), {})
chk('TOP framing survives (NOOP after)', (await c.cmd('NOOP')).bytes.toString().startsWith('+OK'), {})

// negative / bad n
const neg = (await c.cmd(`TOP ${topN} -1`)).bytes.toString()
chk('TOP negative n -> -ERR', neg.startsWith('-ERR'), neg.slice(0, 60))
chk('TOP missing n -> -ERR', (await c.cmd(`TOP ${topN}`)).bytes.toString().startsWith('-ERR'), '')
chk('TOP 0-args -> -ERR', (await c.cmd('TOP')).bytes.toString().startsWith('-ERR'), '')
chk('TOP syntax letters -> -ERR', (await c.cmd(`TOP ${topN} abc`)).bytes.toString().startsWith('-ERR'), '')
chk('TOP unknown msg -> -ERR', (await c.cmd('TOP 9999 5')).bytes.toString().startsWith('-ERR'), '')

// ---- Session (group 4) ----
chk('UIDL single unknown -> -ERR', (await c.cmd('UIDL 9999')).bytes.toString().startsWith('-ERR'), '')
chk('LIST single unknown -> -ERR', (await c.cmd('LIST 9999')).bytes.toString().startsWith('-ERR'), '')
chk('DELE unknown -> -ERR', (await c.cmd('DELE 9999')).bytes.toString().startsWith('-ERR'), '')
const sess1 = numById[bySubject['FORALICE-SESS-1'].id]
chk('DELE sess1 -> +OK', (await c.cmd(`DELE ${sess1}`)).bytes.toString().startsWith('+OK'), '')
const dele2 = (await c.cmd(`DELE ${sess1}`)).bytes.toString()
chk('DELE twice same -> -ERR (deviation: RFC tolerates +OK; benign)', dele2.startsWith('-ERR'), dele2.slice(0, 60))
chk('RETR deleted-in-session -> -ERR', (await c.cmd(`RETR ${sess1}`)).bytes.toString().startsWith('-ERR'), '')
chk('LIST excludes deleted', splitLines(parseResponse((await c.cmd('LIST')).bytes).body).length === setup.aliceMsgs.length - 1, {})
const stat = (await c.cmd('STAT')).bytes.toString()
chk('STAT reflects deletion', stat.startsWith('+OK') && +stat.split(' ')[1] === setup.aliceMsgs.length - 1, stat)
const rset = (await c.cmd('RSET')).bytes.toString()
chk('RSET restores all', rset.startsWith('+OK') && +rset.match(/has (\d+) messages/)?.[1] === setup.aliceMsgs.length && splitLines(parseResponse((await c.cmd('LIST')).bytes).body).length === setup.aliceMsgs.length, rset)
chk('RETR works after RSET', (await c.cmd(`RETR ${sess1}`, { maxMs: 10000 })).bytes.toString().startsWith('+OK'), '')

// transaction commands in AUTH state -> -ERR
const c2 = new Pop3(1101)
await c2.connect()
await c2.takeQuiet(200, 3000)
chk('STAT in AUTH -> -ERR', (await c2.cmd('STAT')).bytes.toString().startsWith('-ERR'), '')
chk('RETR in AUTH -> -ERR', (await c2.cmd('RETR 1')).bytes.toString().startsWith('-ERR'), '')
// QUIT in AUTH state
const q = await c2.cmd('QUIT')
chk('QUIT in AUTH -> +OK + close', q.bytes.toString().startsWith('+OK') && q.closed, q.bytes.toString().slice(0, 60))
c2.close()

// pipelined burst: USER/PASS/STAT/LIST/UIDL/RETR/QUIT at once
const c3 = new Pop3(1101)
await c3.connect()
await c3.takeQuiet(200, 3000)
c3.sendRaw(Buffer.from(`USER ${u.email}\r\nPASS ${u.password}\r\nSTAT\r\nLIST\r\nUIDL\r\nRETR 1\r\nQUIT\r\n`))
const burst = await c3.takeQuiet(600, 10000)
const bstr = burst.bytes.toString('latin1')
const statusLines = bstr.split('\r\n').filter((l) => /^\+OK/.test(l)).length
const ordered = bstr.indexOf('+OK user name accepted') < bstr.indexOf('+OK maildrop has') && bstr.indexOf('+OK maildrop has') < bstr.indexOf('+OK 10 1634') && bstr.indexOf('+OK 10 1634') < bstr.indexOf('1 msg_') && bstr.includes('signing off')
chk('pipelined burst ordered + framed + closed', ordered && burst.closed && statusLines === 7, { head: bstr.slice(0, 80), statusLines, hasQuit: bstr.includes('signing off') })
c3.close()

// pipelined with a garbage verb mid-burst: must not desync
const c4 = new Pop3(1101)
await c4.connect()
await c4.takeQuiet(200, 3000)
c4.sendRaw(Buffer.from(`FOO\r\nBAR 1\r\nNOOP\r\nQUIT\r\n`))
const b4 = await c4.takeQuiet(500, 6000)
const s4 = b4.bytes.toString('latin1')
chk('garbage verbs -> -ERR x2 + NOOP +OK + QUIT framed', s4.startsWith("-ERR unknown command 'FOO'") && s4.includes("-ERR unknown command 'BAR'") && s4.includes('+OK\r\n') && s4.includes('signing off'), { s: s4.slice(0, 120) })
c4.close()

await c.cmd('QUIT')
c.close()
fs.writeFileSync(new URL('../results/t2_top_t4_session.json', import.meta.url), JSON.stringify({ checks }, null, 2))
const fails = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: fails.length, fails: fails.map((f) => ({ n: f.name, d: f.detail })) }, null, 2))
