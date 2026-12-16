// Group 7: cross-protocol consistency (POP3 DELE vs REST, retention purge during open session).
// Dynamic: picks targets from the CURRENT live mailbox (re-runnable after prior state).
import { Pop3, login, restJson, parseResponse, splitLines, getRawBytes, ADMIN_EMAIL, ADMIN_PW } from './lib.mjs'
import fs from 'node:fs'

const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const adminTok = await login(ADMIN_EMAIL, ADMIN_PW, 18086)
const u = setup.users.alice
const atok = await login(u.email, u.password, 18086)
const checks = []
const chk = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

async function restItems() {
  const r = await restJson('GET', '/messages?limit=200', { token: atok })
  return r.json.items ?? []
}
async function pop3Session() {
  const c = new Pop3(1101)
  await c.connect({ timeoutMs: 30000 })
  const g = await c.takeQuiet(200, 3000)
  await c.cmd(`USER ${u.email}`)
  const lp = await c.cmd(`PASS ${u.password}`)
  const uidl = parseResponse((await c.cmd('UIDL')).bytes)
  const rows = splitLines(uidl.body).map((l) => l.toString().split(' ')).filter((r2) => r2.length === 2)
  return { c, greeting: g.bytes.toString(), loginLine: lp.bytes.toString().trim(), rows } // rows: [num, id]
}

const restBefore = await restItems()
chk('REST baseline has >=3 msgs (re-runnable)', restBefore.length >= 3, restBefore.length)

// --- POP3 DELE + QUIT -> REST unchanged; POP3 hides it afterwards ---
let s = await pop3Session()
// NOTE asymmetry (by design): POP3 hides its own registry-deletes AND REST soft-deletes;
// REST does NOT know about POP3 registry deletes. Delta = previously POP3-committed ids.
const hiddenBefore = restBefore.length - s.rows.length
chk('fresh POP3 count <= REST count; delta = registry-hidden (asymmetry documented)', hiddenBefore >= 0, { rest: restBefore.length, pop3: s.rows.length, delta: hiddenBefore })
const [pick1Num, pick1Id] = s.rows[0]
chk('DELE first msg -> +OK', (await s.c.cmd(`DELE ${pick1Num}`)).bytes.toString().startsWith('+OK'), '')
await s.c.cmd('QUIT'); s.c.close()

const restAfterDele = await restItems()
chk('REST UNCHANGED after POP3 DELE+QUIT (builder claim holds)', restAfterDele.length === restBefore.length, { before: restBefore.length, after: restAfterDele.length })
const raw = await getRawBytes(pick1Id, { token: atok })
chk('POP3-DELEd msg still fetchable via REST raw (server state untouched)', raw.status === 200 && raw.buf.length > 0, { status: raw.status })

s = await pop3Session()
chk('new POP3 login hides DELE+QUIT msg (in-process registry)', s.rows.length === restBefore.length - hiddenBefore - 1 && !s.rows.some((r2) => r2[1] === pick1Id), { count: s.rows.length, login: s.loginLine })
chk('RENUMBER after hidden DELE: nums are contiguous 1..n', s.rows.map((r2) => +r2[0]).join(',') === s.rows.map((_, i) => i + 1).join(','), s.rows.map((r2) => r2[0]).join(','))
s.c.close()

// --- REST soft-delete -> POP3 excludes on new session, keeps mid-session (snapshot) ---
const pick2 = s.rows[1] // [num, id]
const midSess = await pop3Session()
const delRes = await restJson('DELETE', `/messages/${pick2[1]}`, { token: atok })
chk('REST DELETE accepted', delRes.status < 300, delRes.status)
const midUidl = parseResponse((await midSess.c.cmd('UIDL')).bytes)
chk('mid-session POP3 still lists REST-deleted msg (snapshot semantics — noted)', midUidl.body.toString().includes(pick2[1]), 'documented snapshot behavior')
midSess.c.close()
const restAfterRestDel = await restItems()
chk('REST count drops after REST soft-delete', restAfterRestDel.length === restBefore.length - 1, restAfterRestDel.length)
s = await pop3Session()
chk('POP3 new session excludes REST-soft-deleted msg (consistency)', !s.rows.some((r2) => r2[1] === pick2[1]) && s.rows.length === restAfterRestDel.length - (hiddenBefore + 1), { count: s.rows.length, rest: restAfterRestDel.length })

// --- retention purge during an OPEN POP3 session ---
const openSess = s // keep it open
const pick3 = s.rows[0] // [num, id] — will be purged underneath
const pol = await restJson('PATCH', '/admin/settings', { token: adminTok, body: { retention: { ttlSeconds: 1 } } })
chk('retention ttl=1s policy set', pol.status < 300, pol.status)
await new Promise((r) => setTimeout(r, 5000)) // jobs tick at 2s
const restAfterPurge = await restItems()
chk('retention purge removed msgs from REST', restAfterPurge.length < openSess.rows.length, { open: openSess.rows.length, after: restAfterPurge.length })
const rr = await openSess.c.cmd(`RETR ${pick3[0]}`, { maxMs: 8000 })
chk('open-session RETR of purged msg -> -ERR (contained, no crash)', rr.bytes.toString().startsWith('-ERR') && !rr.timedOut, rr.bytes.subarray(0, 50).toString())
const noop = await openSess.c.cmd('NOOP')
chk('session alive after purge race (NOOP framed)', noop.bytes.toString().startsWith('+OK'), noop.bytes.subarray(0, 30).toString())
// DELE a purged msg mid-session: still marks (snapshot), QUIT commit of dead id must not crash
const dl = await openSess.c.cmd(`DELE ${pick3[0]}`)
await openSess.c.cmd('QUIT')
chk('DELE purged-in-store msg mid-session + QUIT (no crash)', dl.bytes.toString().startsWith('+OK') || dl.bytes.toString().startsWith('-ERR'), dl.bytes.toString().trim())
openSess.c.close()
const afterDeadQuit = await pop3Session()
chk('server fully healthy after dead-id commit (new login + REST alive)', afterDeadQuit.rows.length === 0 && (await restItems()).length === 0, afterDeadQuit.rows.length)
afterDeadQuit.c.close()
await restJson('PATCH', '/admin/settings', { token: adminTok, body: { retention: null } })

fs.writeFileSync(new URL('../results/t7_crossproto.json', import.meta.url), JSON.stringify({ checks }, null, 2))
const f = checks.filter((k) => !k.pass)
console.log(JSON.stringify({ total: checks.length, failed: f.length, fails: f.map((x) => ({ n: x.name, d: x.detail })) }, null, 2))
