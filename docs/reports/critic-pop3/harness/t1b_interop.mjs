// t1b: does REAL POP3 client software un-stuff RETR? curl + python poplib vs dotstorm msg.
import { login, PW, getRawBytes } from './lib.mjs'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const msg = setup.aliceMsgs.find((m) => m.subject === 'FORALICE-T1 dotstorm')
const tok = await login(u.email, u.password, 18086)
const stored = (await getRawBytes(msg.id, { token: tok })).buf

const checks = []
const url = 'pop3://127.0.0.1:1101'

// curl RETR of the dotstorm message. curl follows framing and (per docs) does NOT
// un-stuff RETR content. We fetch by UIDL via --uidl then retr.
try {
  const out = execFileSync('curl', ['-s', '--url', url, '--user', `${u.email}:${u.password}`, '--request', 'RETR', String(1), '--output', '-'], { maxBuffer: 1 << 20 })
  // find curl's downloaded body between headers; simpler: use --include off. curl writes just the raw message for RETR to stdout
  checks.push({ name: 'curl RETR available', raw: out.toString('latin1'), rawEqStored: Buffer.from(out.toString('latin1'), 'latin1').equals(stored), len: out.length, storedLen: stored.length })
} catch (e) { checks.push({ name: 'curl RETR available', err: String(e).slice(0, 200) }) }

// python poplib
try {
  const py = `
import poplib
p = poplib.POP3('127.0.0.1', 1101)
p.user(${JSON.stringify(u.email)}); p.pass_(${JSON.stringify(u.password)})
# find dotstorm by UIDL
list_ = p.list()[1]
uidls = p.uidl()[1]
target = None
for line in uidls:
    s = line.decode('latin1')
    if s.endswith(${JSON.stringify(msg.id)}):
        target = int(s.split()[0]); break
raw = p.retr(target)  # returns (resp, [lines], octets) -- poplib ALREADY strips one leading dot on multi-line? test
lines = raw[1]
body = b'\\r\\n'.join(lines)
p.quit()
import sys
print('TARGET', target)
print('LEN', len(body))
# also get stored via our caller
print('HAS_LONE_DOT_LINE', b'\\r\\n.\\r\\n' in body)
print('HAS_DOTDOT_LINE', b'\\r\\n..\\r\\n' in body)
print('TAIL', repr(body[-90:]))
`
  const out = execFileSync('python', ['-c', py], { maxBuffer: 1 << 20 }).toString('latin1')
  checks.push({ name: 'python poplib RETR', out })
} catch (e) { checks.push({ name: 'python poplib RETR', err: String(e).slice(0, 300) }) }

fs.writeFileSync(new URL('../results/t1b_interop.json', import.meta.url), JSON.stringify({ checks, storedTail: stored.subarray(-90).toString('latin1'), storedLen: stored.length }, null, 2))
console.log(JSON.stringify(checks.map((c) => ({ name: c.name, len: c.len, rawEqStored: c.rawEqStored, out: c.out ? c.out.slice(0, 500) : c.err })), null, 2))
