// Group 6: caps + env (run against boot B: POP3_MAX_CONNECTIONS=4, POP3_TIMEOUT_MIN=0.05).
import { Pop3, login, PW } from './lib.mjs'
import fs from 'node:fs'
const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const checks = []
const chk = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

// fill 4 connections, 5th must get -ERR + close, others unaffected
const conns = []
for (let i = 0; i < 4; i++) {
  const c = new Pop3(1102)
  await c.connect({ timeoutMs: 8000 })
  const g = await c.takeQuiet(200, 3000)
  conns.push(c)
  chk(`conn ${i + 1} greeting`, g.bytes.toString().startsWith('+OK'), g.bytes.subarray(0, 40).toString())
}
const c5 = new Pop3(1102)
await c5.connect({ timeoutMs: 8000 })
const g5 = await c5.takeQuiet(300, 4000)
chk('conn 5 -> -ERR limit + close', g5.bytes.toString().startsWith('-ERR') && g5.closed, g5.bytes.subarray(0, 70).toString())
c5.close()
// existing sessions still usable
let allAlive = true
for (const c of conns) {
  const r = await c.cmd('NOOP')
  if (!r.bytes.toString().startsWith('+OK')) allAlive = false
  c.close()
}
chk('after-limit existing 4 sessions fine (no crash)', allAlive, '')
// 6th connect later (after frees) works again
await new Promise((r) => setTimeout(r, 400))
const c6 = new Pop3(1102)
await c6.connect({ timeoutMs: 8000 })
const g6 = await c6.takeQuiet(250, 3000)
chk('slot reuse after frees -> greeting again', g6.bytes.toString().startsWith('+OK'), g6.bytes.subarray(0, 40).toString())
c6.close()

// idle timeout: POP3_TIMEOUT_MIN=0.05 => 3s
const idle = new Pop3(1102)
await idle.connect({ timeoutMs: 20000 })
await idle.takeQuiet(200, 3000)
const t0 = Date.now()
const idleResp = await idle.cmd('NOOP') // reset timer
const idleWait = await idle.takeQuiet(500, 9000) // wait for -ERR idle
const dt = Date.now() - t0
chk('idle timeout ~3s: -ERR connection idle + close', idleWait.bytes.toString().includes('-ERR connection idle') && idleWait.closed, { dtMs: dt, resp: idleWait.bytes.toString().trim() })
idle.close()

fs.writeFileSync(new URL('../results/t6_caps.json', import.meta.url), JSON.stringify({ checks }, null, 2))
const f = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: f.length, fails: f.map((x) => ({ n: x.name, d: x.detail })) }, null, 2))
