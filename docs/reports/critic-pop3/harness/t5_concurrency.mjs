// Group 5: multi-session concurrency + per-user visibility isolation.
import { Pop3, login, parseResponse, splitLines } from './lib.mjs'
import fs from 'node:fs'

const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const checks = []
const chk = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

async function session(name) {
  const u = setup.users[name]
  const c = new Pop3(1101)
  await c.connect(); await c.takeQuiet(200, 3000)
  await c.cmd(`USER ${u.email}`)
  const lp = await c.cmd(`PASS ${u.password}`)
  const uidl = parseResponse((await c.cmd('UIDL')).bytes)
  const ids = splitLines(uidl.body).map((l) => l.toString().split(' ')[1]).filter(Boolean)
  return { c, login: lp.bytes.toString(), ids }
}

// concurrent 5-user fan-out
const names = ['alice', 'bob', 'carol', 'dana', 'erik']
const sess = await Promise.all(names.map(session))
const idsOf = Object.fromEntries(names.map((n, i) => [n, sess[i].ids]))
for (const n of names) chk(`login ${n} -> transaction`, sess[n === 'alice' ? 0 : names.indexOf(n)].login.startsWith('+OK maildrop has'), sess[names.indexOf(n)].login.trim())
chk('alice sees 10', idsOf.alice.length === 10, idsOf.alice.length)
chk('bob sees FORSHARED only (1)', idsOf.bob.length === 1, idsOf.bob)
chk('dana sees FORSHARED only (1)', idsOf.dana.length === 1, idsOf.dana)
chk('carol sees FORCAROL only (1)', idsOf.carol.length === 1, idsOf.carol)
chk('erik sees FORERIK only (1)', idsOf.erik.length === 1, idsOf.erik)
chk('bob/dana share the same id; none see alice msg', idsOf.bob[0] === idsOf.dana[0] && !idsOf.bob.some((id) => idsOf.alice.includes(id)), { bob: idsOf.bob, alice: idsOf.alice.length })

// anonymous not POP-capable (sentinel hash)
const anon = new Pop3(1101)
await anon.connect(); await anon.takeQuiet(200, 3000)
await anon.cmd('USER anonymous@mailcollect.invalid')
const ap = await anon.cmd('PASS whatever123')
chk('anonymous POP3 login refused', ap.bytes.toString().startsWith('-ERR'), ap.bytes.toString().trim())
anon.close()

// user A DELE + QUIT does not affect user B's live or new session
const sharedId = idsOf.bob[0]
const bIdx = names.indexOf('bob')
// alice DELEs her own; also try: can alice DELE anything bob sees? alice's session only has her own msgs — isolation means bob's shared msg is NOT in alice's mailbox at all
const aSess = sess[0]
const aIds = parseResponse((await aSess.c.cmd('UIDL')).bytes).body.toString()
chk('shared FORSHARED msg never appears in alice mailbox', !aIds.includes(sharedId), '')
// bob DELEs shared msg (only msg = num 1) and QUITs; dana's LIVE session unaffected, dana NEW session still sees it
await sess[bIdx].c.cmd('DELE 1')
await sess[bIdx].c.cmd('QUIT')
const dLive = await sess[names.indexOf('dana')].c.cmd('LIST')
chk('dana live session unaffected by bob DELE+QUIT', dLive.bytes.toString().includes(' 1 ') && !dLive.bytes.toString().startsWith('-ERR'), dLive.bytes.toString().trim())
const dana2 = await session('dana')
chk('dana NEW session still sees shared msg (registry is per-user)', dana2.ids.includes(sharedId), dana2.ids)
// bob reconnect: hidden for bob
const bob2 = await session('bob')
chk('bob NEW session no longer sees DELE+QUIT msg', !bob2.ids.includes(sharedId), bob2.ids)
// carol/erik cleanup
for (const i of [names.indexOf('carol'), names.indexOf('erik'), names.indexOf('dana')]) sess[i].c.close()
aSess.c.close(); dana2.c.close(); bob2.c.close()

// SMTP-ingested anon msg visible to anon REST but not to erik POP3 (already: PUBLIC-nobody not in erik list)
chk('PUBLIC-nobody msg not in any user POP3 mailbox', names.every((n) => !idsOf[n].some((id) => id === setup.aliceMsgs.find((m) => m.subject === 'PUBLIC-nobody')?.id)), 'no-op: PUBLIC id not in user lists (verify below)')

fs.writeFileSync(new URL('../results/t5_concurrency.json', import.meta.url), JSON.stringify({ checks, idsOf: Object.fromEntries(Object.entries(idsOf).map(([k, v]) => [k, v.length])) }, null, 2))
const fails = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: fails.length, fails: fails.map((f) => ({ n: f.name, d: f.detail })) }, null, 2))
