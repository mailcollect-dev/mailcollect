// Group 1: framing torture — RETR byte-exactness vs REST raw, both client modes.
import { Pop3, login, PW, parseResponse, unstuffBody, getRawBytes, splitLines } from './lib.mjs'
import fs from 'node:fs'

const POP3 = 1101, HTTP = 18086
const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const tok = await login(u.email, u.password, HTTP)
const bySubject = Object.fromEntries(setup.aliceMsgs.map((m) => [m.subject, m]))

const checks = []
function chk(name, pass, detail) { checks.push({ name, pass: !!pass, detail }) }

const c = new Pop3(POP3)
await c.connect()
await c.takeQuiet(200, 3000) // greeting
const ok = await c.cmd(`USER ${u.email}`)
if (!ok.bytes.toString().startsWith('+OK')) { console.log('FATAL login preamble', ok.bytes.toString()); process.exit(1) }
await c.cmd(`PASS ${u.password}`)

// LIST octets vs REST size (checked after UIDL map is built below)
const list = parseResponse((await c.cmd('LIST')).bytes)
const listMap = {}
for (const l of splitLines(list.body)) {
  const m = l.toString().match(/^(\d+) (\d+)$/)
  if (m) listMap[m[1]] = +m[2]
}

// UIDL map -> num
const uidl = parseResponse((await c.cmd('UIDL')).bytes)
const numById = {}
for (const l of splitLines(uidl.body)) {
  const m = l.toString().match(/^(\d+) (\S+)$/)
  if (m) numById[m[2]] = +m[1]
}
chk('UIDL count == LIST count', splitLines(uidl.body).length === Object.keys(listMap).length, {})
for (const [subj, msg] of Object.entries(bySubject)) {
  const num = numById[msg.id]
  chk(`LIST size matches REST size [${subj}]`, listMap[String(num)] === msg.size, { pop3: listMap[String(num)], rest: msg.size })
}

for (const [subj, msg] of Object.entries(bySubject)) {
  const num = numById[msg.id]
  if (!num) { chk(`num lookup ${subj}`, false, 'id not in UIDL'); continue }
  const restRaw = await getRawBytes(msg.id, { token: tok })
  const r = parseResponse((await c.cmd(`RETR ${num}`, { maxMs: 15000 })).bytes)
  chk(`RETR +OK for ${subj}`, r.first.startsWith('+OK'), r.first)
  const rawMode = r.body // terminator already stripped by parseResponse
  const unstuffed = unstuffBody(r)
  const rawEq = rawMode.equals(restRaw.buf)
  const unstuffEq = unstuffed.equals(restRaw.buf)
  chk(`RETR exact WITHOUT unstuff [${subj}]`, rawEq, { rawLen: rawMode.length, restLen: restRaw.buf.length })
  chk(`RETR exact WITH unstuff [${subj}]`, unstuffEq, { unLen: unstuffed.length, restLen: restRaw.buf.length })
  // framing integrity: after a lone-dot body, next command must still be framed
  const nxt = await c.cmd('NOOP')
  chk(`framing survives RETR [${subj}]`, nxt.bytes.toString().startsWith('+OK'), nxt.bytes.subarray(0, 40).toString())
  if (!rawEq || !unstuffEq) {
    // locate first difference
    const ref = restRaw.buf
    const cmp = !rawEq ? rawMode : unstuffed
    let off = -1
    for (let i = 0; i < Math.max(ref.length, cmp.length); i++) { if (ref[i] !== cmp[i]) { off = i; break } }
    chk(`  diff offset [${subj}]`, true, { mode: !rawEq ? 'raw' : 'unstuff', firstDiffOffset: off, ref: ref.subarray(Math.max(0, off - 10), off + 20).toString('latin1'), got: cmp.subarray(Math.max(0, off - 10), off + 20).toString('latin1') })
  }
}

// dotstorm specifics: confirm stored raw really contains a lone '.' line
const ds = bySubject['FORALICE-T1 dotstorm']
const dsRaw = (await getRawBytes(ds.id, { token: tok })).buf
const dsLines = splitLines(dsRaw).map((b) => b.toString('latin1'))
chk('stored dotstorm has lone-dot line', dsLines.includes('.'), { lines: dsLines.slice(-7) })
chk('stored dotstorm has ..-line', dsLines.includes('..'), {})
chk('stored dotstorm has .tail-dot. line', dsLines.includes('.tail-dot.'), {})
// what a naive NON-unstuffing client receives for the dotstorm:
const dsNum = numById[ds.id]
const dsR = parseResponse((await c.cmd(`RETR ${dsNum}`, { maxMs: 15000 })).bytes)
const naive = splitLines(dsR.body).map((b) => b.toString('latin1'))
chk('naive client sees DOT-CORRUPTED body for lone-dot msg (extra leading dot)', naive.join('|') !== dsLines.join('|') && naive.includes('..'), { naiveTail: naive.slice(-7), storedTail: dsLines.slice(-7) })

// NUL byte survived?
const bin = bySubject['FORALICE-T3 binary']
const binNum = numById[bin.id]
const binR = parseResponse((await c.cmd(`RETR ${binNum}`, { maxMs: 15000 })).bytes)
chk('NUL byte preserved through RETR (unstuff mode)', unstuffBody(binR).includes(0x00), { hadNulRest: (await getRawBytes(bin.id, { token: tok })).buf.includes(0x00) })

await c.cmd('QUIT')
c.close()

fs.writeFileSync(new URL('../results/t1_framing.json', import.meta.url), JSON.stringify({ checks }, null, 2))
const fails = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: fails.length, fails: fails.map((f) => ({ name: f.name, detail: f.detail })) }, null, 2))
