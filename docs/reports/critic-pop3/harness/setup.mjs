// Setup: create users + rules via admin REST, ingest fixture messages via raw SMTP,
// map subjects -> message ids. Saves results/setup.json.
import { restJson, login, PW, ADMIN_PW, ADMIN_EMAIL, smtpSend, wireFromLines } from './lib.mjs'
import fs from 'node:fs'

const HTTP = 18086, SMTP = 11030

const users = ['alice', 'bob', 'carol', 'dana', 'erik', 'dave', 'eve']
const out = { users: {}, rules: {}, msgs: {}, raws: {}, errors: [] }

const admin = await login(ADMIN_EMAIL, ADMIN_PW, HTTP)
out.adminLogin = 'ok'

for (const name of users) {
  const email = `${name}@mc.critic`
  const password = name === 'eve' ? 'Pä' + 'sswörd-µ' + '2026' : PW(name)
  const r = await restJson('POST', '/admin/users', { token: admin, body: { email, password, name } })
  if (r.status !== 201 && r.status !== 200) { out.errors.push(`create ${name}: ${r.status} ${r.text.slice(0, 200)}`); continue }
  out.users[name] = { id: r.json.id ?? r.json.user?.id, email, password }
}
out.users.admin = { email: ADMIN_EMAIL, password: ADMIN_PW, token: admin }

// dave gets disabled (for disabled-user auth test)
if (out.users.dave?.id) {
  const r = await restJson('PATCH', `/admin/users/${out.users.dave.id}`, { token: admin, body: { enabled: false } })
  out.users.dave.disabled = r.status
}

// rules: subject-tag -> user targets
async function rule(kind, targets, value) {
  const r = await restJson('POST', '/admin/rules', {
    token: admin,
    body: {
      kind,
      targets,
      match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value }] },
      enabled: true,
    },
  })
  if (r.status >= 400) out.errors.push(`rule ${value}: ${r.status} ${r.text.slice(0, 200)}`)
  return r.json
}
out.rules.forAlice = await rule('allow', [{ kind: 'user', userId: out.users.alice.id }], 'FORALICE')
out.rules.forShared = await rule('allow', [
  { kind: 'user', userId: out.users.bob.id },
  { kind: 'user', userId: out.users.dana.id },
], 'FORSHARED')
out.rules.forCarol = await rule('allow', [{ kind: 'user', userId: out.users.carol.id }], 'FORCAROL')
out.rules.forErik = await rule('allow', [{ kind: 'user', userId: out.users.erik.id }], 'FORERIK')
out.rules.forDave = await rule('allow', [{ kind: 'user', userId: out.users.dave.id }], 'FORDAVE')

// ---- fixture messages over raw SMTP (wire lines pre-stuffed for SMTP transparency) ----

function msgLines(subject, extraHeaders, bodyWireLines) {
  const lines = [
    `From: sender@ext.test`,
    `To: recipient@mc.critic`,
    `Subject: ${subject}`,
    ...extraHeaders,
    `Date: Wed, 16 Dec 2026 10:00:00 +0100`,
    ``,
    ...bodyWireLines,
  ]
  return wireFromLines(lines)
}

// M1 dot-storm: stored body will be: first / . / .. / ... / .tail-dot. / mid .. double
// (wire: every dot-leading line carries one extra dot for SMTP unstuff)
const m1 = msgLines('FORALICE-T1 dotstorm', [], [
  'first',
  '..',
  '...',
  '....',
  '..tail-dot.',
  'mid .. double',
])

// M2 binary: 8BITMIME multipart + base64 attachment + NUL byte in a header and body
const attach = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x41, 0x2e, 0x00, 0x2e]) // includes '.' bytes
const b64 = attach.toString('base64')
const m2 = wireFromLines([
  'From: bin@ext.test',
  'To: recipient@mc.critic',
  Buffer.from('Subject: FORALICE-T3 binary', 'utf8'),
  Buffer.from('X-Nul: nul' + String.fromCharCode(0) + 'header', 'utf8'),
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="BND42"',
  'Content-Transfer-Encoding: 8BIT',
  '',
  '--BND42',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'text part ok',
  'body nul:' + Buffer.from([0x00]) + 'after-nul',
  '--BND42',
  'Content-Type: application/octet-stream',
  'Content-Transfer-Encoding: base64',
  '',
  b64,
  '--BND42--',
])

// M4/M5: lone-LF and no-final-newline probes
const m4 = wireFromLines(['Subject: FORALICE-T4 bareLF', '', 'a', 'b', ''])
const m5 = wireFromLines(['Subject: FORALICE-T5 nofinalNL', '', 'line1', 'line2'])

const m6 = msgLines('FORALICE-SESS-1', [], ['body one'])
const m7 = msgLines('FORALICE-SESS-2', [], ['body two'])
const m8 = msgLines('FORALICE-SESS-3', [], ['body three'])
const m9 = msgLines('FORALICE-SESS-4', [], ['body four'])
const mA = msgLines('FORALICE-TOP-big', [], Array.from({ length: 50 }, (_, i) => `l${i}`))

const mB = msgLines('FORSHARED-XY', [], ['shared body'])
const mC = msgLines('FORCAROL-only', [], ['carol body'])
const mD = msgLines('FORERIK-only', [], ['erik body'])
const mE = msgLines('FORALICE-ONLY', [], ['alice private'])
const mF = msgLines('PUBLIC-nobody', [], ['public anon body'])
const mG = msgLines('FORDAVE-disabled', [], ['dave body'])

const fixtures = [
  ['T1_dotstorm', m1], ['T3_binary', m2], ['T4_bareLF', m4], ['T5_nofinalNL', m5],
  ['SESS-1', m6], ['SESS-2', m7], ['SESS-3', m8], ['SESS-4', m9], ['TOP-big', mA],
  ['FORSHARED-XY', mB], ['FORCAROL-only', mC], ['FORERIK-only', mD],
  ['FORALICE-ONLY', mE], ['PUBLIC-nobody', mF], ['FORDAVE-disabled', mG],
]

for (const [tag, data] of fixtures) {
  try {
    const r = await smtpSend(SMTP, 'sender@ext.test', 'catcher@mc.critic', data)
    out.raws[tag] = r.result ?? { failed: true, transcriptTail: r.transcript.slice(-300) }
  } catch (e) {
    out.raws[tag] = { error: String(e) }
  }
}

// map subject -> id via REST list (admin sees all? use per-rule user)
async function findMsgs(token) {
  const all = []
  let cursor
  for (;;) {
    const r = await restJson('GET', '/messages?limit=200' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), { token })
    if (r.status !== 200) { out.errors.push(`list: ${r.status} ${r.text.slice(0, 150)}`); break }
    all.push(...(r.json.items ?? []))
    cursor = r.json.nextCursor
    if (!cursor) break
  }
  return all
}

const aliceTok = await login(out.users.alice.email, out.users.alice.password, HTTP)
const anonMsgs = await findMsgs(admin) // admin may not see all; capture whatever
out.aliceMsgs = (await findMsgs(aliceTok)).map((m) => ({ id: m.id, subject: m.subject, size: m.size }))
out.adminMsgs = anonMsgs.map((m) => ({ id: m.id, subject: m.subject, size: m.size }))

fs.mkdirSync(new URL('../results/', import.meta.url), { recursive: true })
fs.writeFileSync(new URL('../results/setup.json', import.meta.url), JSON.stringify(out, null, 2))
console.log(JSON.stringify({
  users: Object.keys(out.users).length,
  smtp: Object.fromEntries(Object.entries(out.raws).map(([k, v]) => [k, v.code ?? v.error ?? 'no-result'])),
  aliceMsgCount: out.aliceMsgs.length,
  errors: out.errors,
}, null, 2))
