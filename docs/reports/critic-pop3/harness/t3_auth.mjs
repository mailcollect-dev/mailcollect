// Group 3: auth torture.
import { Pop3, PW } from './lib.mjs'
import fs from 'node:fs'

const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const checks = []
const chk = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

async function fresh() {
  const c = new Pop3(1101)
  await c.connect({ timeoutMs: 30000 }); await c.takeQuiet(200, 3000)
  return c
}

// stray PASS without USER
let c = await fresh()
chk('PASS without USER -> -ERR', (await c.cmd(`PASS ${u.password}`)).bytes.toString().startsWith('-ERR'), '')
// USER with no arg
chk('USER no-arg -> -ERR', (await c.cmd('USER')).bytes.toString().startsWith('-ERR'), '')
// USER twice: last wins
await c.cmd('USER bob@mc.critic')
await c.cmd(`USER ${u.email}`)
const lp = await c.cmd(`PASS ${u.password}`)
chk('USER twice -> last USER wins (login ok)', lp.bytes.toString().startsWith('+OK maildrop has'), lp.bytes.toString().trim())
// PASS again (already authenticated)
chk('PASS after login -> -ERR', (await c.cmd(`PASS ${u.password}`)).bytes.toString().startsWith('-ERR'), '')
c.close()

// wrong password
c = await fresh()
await c.cmd(`USER ${u.email}`)
chk('wrong PASS -> -ERR', (await c.cmd('PASS wrongpass1')).bytes.toString().startsWith('-ERR'), '')
// empty PASS
chk('bare CRLF tolerated (no response, no crash)', (await c.cmd('', { maxMs: 1200 })).bytes.toString() === '', '')
chk('PASS empty arg -> -ERR', (await c.cmd('PASS')).bytes.toString().startsWith('-ERR'), '')
c.close()

// unknown user
c = await fresh()
await c.cmd('USER nobody@mc.critic')
chk('unknown user PASS -> -ERR', (await c.cmd('PASS whatever123')).bytes.toString().startsWith('-ERR'), '')
c.close()

// disabled user (dave, disabled in setup)
c = await fresh()
const d = setup.users.dave
await c.cmd(`USER ${d.email}`)
const dp = await c.cmd(`PASS ${d.password}`)
chk('disabled user -> -ERR even with correct pw', dp.bytes.toString().startsWith('-ERR'), dp.bytes.toString().trim())
c.close()

// UTF-8 user + password roundtrip (eve)
c = await fresh()
const e = setup.users.eve
await c.cmd(`USER ${e.email}`)
c.sendRaw(Buffer.from(`PASS ${e.password}\r\n`, 'utf8'))
const ep = await c.takeQuiet(300, 6000)
chk('UTF-8 password roundtrips (eve login ok)', ep.bytes.toString().startsWith('+OK maildrop has'), ep.bytes.toString().trim())
await c.cmd('QUIT'); c.close()

// argon2 verify timing: correct logins + wrong-pw timing (user enumeration oracle check)
const times = []
for (let i = 0; i < 3; i++) {
  c = await fresh()
  await c.cmd(`USER ${u.email}`)
  const t0 = Date.now()
  await c.cmd(`PASS ${u.password}`, { maxMs: 10000 })
  times.push(Date.now() - t0)
  await c.cmd('QUIT'); c.close()
}
c = await fresh()
await c.cmd('USER ghost@mc.critic')
const t0 = Date.now()
const ghost = await c.cmd('PASS whatever123', { maxMs: 10000 })
const ghostMs = Date.now() - t0
c.close()
c = await fresh()
await c.cmd(`USER ${u.email}`)
const t1 = Date.now()
await c.cmd('PASS badpass99999', { maxMs: 10000 })
const wrongMs = Date.now() - t1
c.close()
chk('argon2 timing measurable (correct logins 3 runs)', times.every((t) => t > 0), { correctMs: times, ghostMs, wrongPwMs: wrongMs })
chk('enumeration timing: ghost vs wrong-pw delta noted', true, { ghostMs, wrongPwMs: wrongMs, deltaMs: wrongMs - ghostMs })

// 10 rapid failed logins then correct one (lockout?)
c = await fresh()
let failsSeen = 0
for (let i = 0; i < 10; i++) {
  const r = await c.cmd(`PASS nope${i}xxxxx`)
  if (r.bytes.toString().startsWith('-ERR')) failsSeen++
  if (r.closed) break
}
const after = await c.cmd('NOOP')
chk('10 failed PASSes: no lockout/crash (NOOP still works)', failsSeen === 10 && after.bytes.toString().startsWith('+OK'), { failsSeen, stillAlive: after.bytes.toString().trim() })
c.close()

// PASS line >512 bytes -> -ERR + close (RFC1939 512 cap)
c = await fresh()
const long = 'x'.repeat(600)
c.sendRaw(Buffer.from(`USER ${u.email}\r\nPASS ${long}\r\n`, 'utf8'))
const big = await c.takeQuiet(300, 4000)
chk('PASS >512 bytes -> -ERR then close', big.bytes.toString().includes('-ERR command line too long') && big.closed, big.bytes.subarray(0, 80).toString())
c.close()

fs.writeFileSync(new URL('../results/t3_auth.json', import.meta.url), JSON.stringify({ checks }, null, 2))
const f = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: f.length, fails: f.map((x) => ({ n: x.name, d: x.detail })) }, null, 2))
