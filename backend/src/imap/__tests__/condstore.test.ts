// IMAP wave 2 suite: CONDSTORE + QRESYNC (RFC 7162), ESEARCH (RFC 4731),
// APS sync reconciliation, COPYUID on plain COPY/MOVE.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { newId } from '../../storage/ids.js'
import type { StoredMessageMeta } from '../../contracts.js'
import { createEventBus, type InProcessEventBus } from '../../core/eventbus.js'
import { ImapListener } from '../index.js'
import { ImapTestClient, quote, type CommandResponse } from './helpers/imap-client.js'

const quietLogger = {
  info: (..._args: unknown[]) => {},
  warn: (..._args: unknown[]) => {},
  error: (...args: unknown[]) => {
    if (process.env.IMAP_TEST_DEBUG) console.error('[imap error]', ...args)
  },
}

const ADMIN_EMAIL = 'cond-admin@example.com'
const ADMIN_PASSWORD = '***'

let dir = ''
let storage: StorageHandles
let bus: InProcessEventBus
let imap: ImapListener
let port = 0
let adminId = ''

interface Fix {
  id: string
  raw: Buffer
  subject: string
  receivedAt: string
}
const fixtures: Fix[] = []

function seedFixtures(): void {
  fixtures.push(
    {
      id: newId('msg'),
      raw: Buffer.from(
        'From: alice@example.com\r\nTo: bob@example.com\r\nSubject: cond one\r\nMessage-ID: <cond1@test>\r\n\r\nbody one\r\n',
        'utf8',
      ),
      subject: 'cond one',
      receivedAt: '2026-01-01T10:00:00.000Z',
    },
    {
      id: newId('msg'),
      raw: Buffer.from(
        'From: carol@example.com\r\nTo: bob@example.com\r\nSubject: cond two\r\nMessage-ID: <cond2@test>\r\n\r\nbody two\r\n',
        'utf8',
      ),
      subject: 'cond two',
      receivedAt: '2026-01-01T10:01:00.000Z',
    },
  )
}

async function insertFixtures(): Promise<void> {
  for (const f of fixtures) {
    const rawPath = await storage.files.saveRaw(f.id, f.raw)
    const meta: StoredMessageMeta = {
      id: f.id,
      rawPath,
      receivedAt: f.receivedAt,
      from: 'seed@example.com',
      to: ['bob@example.com'],
      cc: [],
      bcc: [],
      subject: f.subject,
      messageId: `<${f.id}@test>`,
      inReplyTo: null,
      references: [],
      size: f.raw.length,
      snippet: f.subject,
      attachments: [],
      bodyText: f.raw.toString('utf8'),
      headers: { subject: f.subject },
    }
    await storage.messages.insert(meta)
  }
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-imap-cond-'))
  seedFixtures()
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  const admin = await storage.users.getUserByEmail(ADMIN_EMAIL)
  adminId = admin?.id ?? ''
  await storage.folders.ensureSystemFolders(adminId)
  await insertFixtures()
  bus = createEventBus(quietLogger)
  imap = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger, maxMessageSize: 64 * 1024 })
  port = (await imap.start()).port
}, 60_000)

afterAll(async () => {
  await imap.stop()
  await storage.close()
  rmSync(dir, { recursive: true, force: true })
}, 30_000)

function lineMatching(r: CommandResponse, re: RegExp): string {
  const line = r.lines.find((l) => re.test(l))
  if (line === undefined) throw new Error(`no line matching ${re}\n---\n${r.lines.join('\n')}`)
  return line
}

async function adminSession(): Promise<ImapTestClient> {
  const c = await ImapTestClient.connect(port)
  await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
  return c
}

function numMatch(text: string, re: RegExp): number {
  const m = re.exec(text)
  if (!m) throw new Error(`no match ${re} in: ${text}`)
  return Number(m[1])
}

interface SelectInfo {
  uidvalidity: number
  highestmodseq: number
  exists: number
}

async function selectBox(c: ImapTestClient, box: string, tag = 'S1', params?: string): Promise<{ r: CommandResponse; info: SelectInfo }> {
  const r = await c.cmd(tag, params ? `SELECT ${box} ${params}` : `SELECT ${box}`)
  expect(r.status, r.tagged).toBe('OK')
  return {
    r,
    info: {
      uidvalidity: numMatch(lineMatching(r, /UIDVALIDITY \d+/), /UIDVALIDITY (\d+)/),
      highestmodseq: numMatch(lineMatching(r, /HIGHESTMODSEQ \d+/), /HIGHESTMODSEQ (\d+)/),
      exists: numMatch(lineMatching(r, /\* \d+ EXISTS/), /\* (\d+) EXISTS/),
    },
  }
}

describe('CONDSTORE basics', () => {
  it('advertises CONDSTORE/QRESYNC/ESEARCH/ENABLE and reports HIGHESTMODSEQ on SELECT/STATUS', async () => {
    const c = await adminSession()
    const cap = await c.cmd('A1', 'CAPABILITY')
    const capLine = lineMatching(cap, /^\* CAPABILITY /)
    for (const name of ['CONDSTORE', 'QRESYNC', 'ESEARCH', 'ENABLE']) expect(capLine).toContain(name)

    const { r, info } = await selectBox(c, 'INBOX', 'A2')
    expect(info.exists).toBe(2)
    expect(info.highestmodseq).toBeGreaterThanOrEqual(3)
    expect(lineMatching(r, /HIGHESTMODSEQ/)).toContain(`HIGHESTMODSEQ ${info.highestmodseq}`)

    // STATUS (HIGHESTMODSEQ) reports the same value
    const st = await c.cmd('A3', 'STATUS INBOX (MESSAGES HIGHESTMODSEQ)')
    expect(lineMatching(st, /^\* STATUS /)).toContain(`HIGHESTMODSEQ ${info.highestmodseq}`)

    // MODSEQ fetch item is a CONDSTORE enabling command (returns UID + MODSEQ)
    const m = await c.cmd('A4', 'FETCH 1 (MODSEQ)')
    const mLine = lineMatching(m, /^\* 1 FETCH /)
    expect(mLine).toContain('UID 1')
    expect(numMatch(mLine, /MODSEQ \((\d+)\)/)).toBeGreaterThanOrEqual(2)
    // after enabling, plain FETCH responses carry UID + MODSEQ as well
    const f = await c.cmd('A5', 'FETCH 1 (FLAGS)')
    const fLine = lineMatching(f, /^\* 1 FETCH /)
    expect(fLine).toContain('UID 1')
    expect(fLine).toContain('MODSEQ (')

    // switching mailboxes emits CLOSED (RFC 7162 §3.2.11)
    const sw = await c.cmd('A6', 'SELECT Archive')
    expect(lineMatching(sw, /^\* OK \[CLOSED\]/)).toContain('CLOSED')
    c.close()
  })

  it('rejects unknown SELECT parameters and QRESYNC without ENABLE', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'SELECT INBOX (BOGUS)')).status).toBe('BAD')
    const q = await c.cmd('A2', 'SELECT INBOX (QRESYNC (1 2))')
    expect(q.status).toBe('BAD')
    expect(q.tagged).toContain('QRESYNC')
    // failed SELECT left no mailbox selected
    expect((await c.cmd('A3', 'FETCH 1 (FLAGS)')).status).toBe('BAD')
    expect((await c.cmd('A4', 'SELECT INBOX')).status).toBe('OK')
    c.close()
  })
})

describe('CONDSTORE flag changes, CHANGEDSINCE and UNCHANGEDSINCE', () => {
  it('bumps modseq on real flag changes only and returns MODSEQ in STORE responses', async () => {
    const c = await adminSession()
    const { info: start } = await selectBox(c, 'INBOX', 'A1', '(CONDSTORE)')

    const s1 = await c.cmd('A2', 'STORE 1 +FLAGS (\\Seen)')
    const line1 = lineMatching(s1, /^\* 1 FETCH /)
    expect(line1).toContain('UID 1')
    expect(line1).toContain('FLAGS (\\Seen)')
    const m1 = numMatch(line1, /MODSEQ \((\d+)\)/)
    expect(m1).toBeGreaterThan(start.highestmodseq)
    expect(lineMatching(await c.cmd('A3', 'STATUS INBOX (HIGHESTMODSEQ)'), /^\* STATUS /)).toContain(
      `HIGHESTMODSEQ ${m1}`,
    )

    // setting a flag that is already set must not change the mod-sequence
    const noop = await c.cmd('A4', 'STORE 1 +FLAGS.SILENT (\\Seen)')
    expect(noop.lines.some((l) => l.startsWith('* ') && l.includes(' FETCH '))).toBe(false)
    expect(lineMatching(await c.cmd('A5', 'STATUS INBOX (HIGHESTMODSEQ)'), /^\* STATUS /)).toContain(
      `HIGHESTMODSEQ ${m1}`,
    )

    // .SILENT still suppresses the FETCH response without UNCHANGEDSINCE, but bumps modseq
    const s2 = await c.cmd('A6', 'UID STORE 2 +FLAGS.SILENT (\\Flagged)')
    expect(s2.lines.some((l) => l.startsWith('* ') && l.includes(' FETCH '))).toBe(false)
    const hm2 = numMatch(lineMatching(await c.cmd('A7', 'STATUS INBOX (HIGHESTMODSEQ)'), /^\* STATUS /), /HIGHESTMODSEQ (\d+)/)
    expect(hm2).toBeGreaterThan(m1)

    // CHANGEDSINCE returns only messages touched after m1
    const changed = await c.cmd('A8', `UID FETCH 1:* (FLAGS) (CHANGEDSINCE ${m1})`)
    const fetchLines = changed.lines.filter((l) => l.startsWith('* ') && l.includes(' FETCH '))
    expect(fetchLines).toHaveLength(1)
    expect(fetchLines[0]).toContain('UID 2')
    expect(fetchLines[0]).toContain('FLAGS (\\Flagged)')
    expect(fetchLines[0]).toContain('MODSEQ (')
    const none = await c.cmd('A9', `UID FETCH 1:* (FLAGS) (CHANGEDSINCE ${hm2})`)
    expect(none.lines.some((l) => l.startsWith('* ') && l.includes(' FETCH '))).toBe(false)
    c.close()
  })

  it('UNCHANGEDSINCE succeeds below the threshold and reports MODIFIED for stale messages', async () => {
    const c = await adminSession()
    const { info } = await selectBox(c, 'INBOX', 'A1', '(CONDSTORE)')
    // current per-message modseqs
    const mods = await c.cmd('A2', 'UID FETCH 1:2 (MODSEQ)')
    let m1 = 0
    let m2 = 0
    for (const l of mods.lines) {
      if (l.includes('FETCH')) {
        const mm = /UID (\d+) MODSEQ \((\d+)\)/.exec(l)
        if (mm) {
          if (mm[1] === '1') m1 = Number(mm[2])
          if (mm[1] === '2') m2 = Number(mm[2])
        }
      }
    }
    expect(m1).toBeGreaterThan(0)
    expect(m2).toBeGreaterThan(0)

    // uid 1 at its current modseq: conditional STORE passes, FETCH sent even with .SILENT
    const ok = await c.cmd('A3', `UID STORE 1 (UNCHANGEDSINCE ${m1}) +FLAGS.SILENT (\\Deleted)`)
    expect(ok.status, ok.tagged).toBe('OK')
    expect(ok.tagged).not.toContain('MODIFIED')
    const okLine = lineMatching(ok, /^\* 1 FETCH /)
    expect(okLine).toContain('UID 1')
    expect(okLine).toContain('FLAGS (\\Seen \\Deleted)')
    const m1New = numMatch(okLine, /MODSEQ \((\d+)\)/)
    expect(m1New).toBeGreaterThan(m1)

    // stale threshold for uid 1 (m1) fails; fresh-enough uid 2 (m2 <= ... hmm) —
    // use threshold = m2: uid 1 is now > m2, uid 2 is at m2 and passes
    const cond = await c.cmd('A4', `UID STORE 1:2 (UNCHANGEDSINCE ${m2}) +FLAGS.SILENT (\\Flagged)`)
    expect(cond.status).toBe('OK')
    expect(cond.tagged).toContain('[MODIFIED 1]')
    // uid 2 was changed (accepted); uid 1 was left untouched
    const uid1 = await c.cmd('A5', 'UID FETCH 1 (FLAGS)')
    expect(lineMatching(uid1, /^\* 1 FETCH /)).toContain('FLAGS (\\Seen \\Deleted)')
    expect(info.highestmodseq).toBeGreaterThan(0)
    // tidy up: clear \Deleted on uid 1
    await c.cmd('A6', 'UID STORE 1 -FLAGS.SILENT (\\Deleted)')
    c.close()
  })
})

describe('CONDSTORE SEARCH and ESEARCH', () => {
  it('SEARCH MODSEQ returns matches with the highest modseq; ESEARCH result options work', async () => {
    const c = await adminSession()
    await selectBox(c, 'INBOX', 'A1', '(CONDSTORE)')

    const mods = await c.cmd('A2', 'UID FETCH 1:2 (MODSEQ)')
    const modseqByUid = new Map<number, number>()
    for (const l of mods.lines) {
      const mm = /UID (\d+) MODSEQ \((\d+)\)/.exec(l)
      if (mm) modseqByUid.set(Number(mm[1]), Number(mm[2]))
    }
    const m1 = modseqByUid.get(1) ?? 0
    const m2 = modseqByUid.get(2) ?? 0
    const maxMod = Math.max(m1, m2)

    const plain = await c.cmd('A3', 'SEARCH MODSEQ 1')
    expect(lineMatching(plain, /^\* SEARCH/)).toBe(`* SEARCH 1 2 (MODSEQ ${maxMod})`)

    const noMatch = await c.cmd('A4', `UID SEARCH MODSEQ ${maxMod + 50}`)
    expect(lineMatching(noMatch, /^\* SEARCH/)).toBe('* SEARCH')

    // entry-name / entry-type syntax is accepted and ignored (single modseq per message)
    const named = await c.cmd('A5', 'SEARCH MODSEQ "/flags/\\\\Seen" all 1')
    expect(lineMatching(named, /^\* SEARCH/)).toContain('* SEARCH 1 2 (MODSEQ ')

    // ESEARCH: COUNT is always included; ALL uses sequence-set syntax
    const all = await c.cmd('A6', 'SEARCH RETURN (ALL) ALL')
    const eAll = lineMatching(all, /^\* ESEARCH /)
    expect(eAll).toContain('(TAG "A6")')
    expect(eAll).toContain('COUNT 2')
    expect(eAll).toContain('ALL 1:2')

    const minmax = await c.cmd('A7', 'SEARCH RETURN (MIN MAX) ALL')
    const eMinMax = lineMatching(minmax, /^\* ESEARCH /)
    expect(eMinMax).toContain('MIN 1')
    expect(eMinMax).toContain('MAX 2')
    expect(eMinMax).toContain('COUNT 2')

    const countOnly = await c.cmd('A8', 'SEARCH RETURN (COUNT) ALL')
    const eCount = lineMatching(countOnly, /^\* ESEARCH /)
    expect(eCount).toContain('COUNT 2')
    expect(eCount).not.toContain('ALL ')
    expect(eCount).not.toContain('MIN ')

    // empty RETURN list means (ALL)
    const emptyOpts = await c.cmd('A9', 'SEARCH RETURN () ALL')
    expect(lineMatching(emptyOpts, /^\* ESEARCH /)).toContain('ALL 1:2')

    // UID SEARCH ESEARCH carries the UID indicator
    const uidEs = await c.cmd('A10', 'UID SEARCH RETURN (ALL) ALL')
    const eUid = lineMatching(uidEs, /^\* ESEARCH /)
    expect(eUid).toContain(' UID ')
    expect(eUid).toContain('ALL 1:2')

    // ESEARCH + MODSEQ: single MIN returns the modseq of the found message
    const esMod = await c.cmd('A11', 'SEARCH RETURN (MIN) MODSEQ 1')
    const eMod = lineMatching(esMod, /^\* ESEARCH /)
    expect(eMod).toContain('MIN 1')
    expect(eMod).toContain(`MODSEQ ${m1}`)

    // ESEARCH + ALL returns the highest modseq of all matched messages
    const esAll = await c.cmd('A12', 'SEARCH RETURN (ALL) MODSEQ 1')
    expect(lineMatching(esAll, /^\* ESEARCH /)).toContain(`MODSEQ ${maxMod}`)

    // RETURN may precede CHARSET
    const cs = await c.cmd('A13', 'SEARCH RETURN (COUNT) CHARSET UTF-8 ALL')
    expect(lineMatching(cs, /^\* ESEARCH /)).toContain('COUNT 2')

    expect((await c.cmd('A14', 'SEARCH RETURN (BOGUS) ALL')).status).toBe('BAD')
    expect((await c.cmd('A15', 'SEARCH RETURN ALL')).status).toBe('BAD')
    c.close()
  })
})

describe('QRESYNC', () => {
  let uv = 0
  let uidBase = 0

  it('ENABLE QRESYNC + SELECT (QRESYNC) reports VANISHED (EARLIER) and changed flags', async () => {
    // Prepare a dedicated mailbox with 3 appended messages.
    const prep = await adminSession()
    expect((await prep.cmd('A1', 'CREATE QBox')).status).toBe('OK')
    for (let i = 1; i <= 3; i++) {
      const raw = Buffer.from(
        `From: x@example.com\r\nTo: y@example.com\r\nSubject: qbox ${i}\r\n\r\nqbox body ${i}\r\n`,
        'utf8',
      )
      const r = await prep.cmdWithLiteral(`A${i + 1}`, 'APPEND QBox', raw)
      expect(r.status, r.tagged).toBe('OK')
      expect(r.tagged).toMatch(new RegExp(`\\[APPENDUID \\d+ ${i}\\]`))
    }
    // ENABLE works only in authenticated state
    expect((await prep.cmd('A5', 'ENABLE QRESYNC')).status).toBe('OK')
    expect(lineMatching(await prep.cmd('A5b', 'CAPABILITY'), /CAPABILITY/)).toBeTruthy()
    prep.close()

    const c = await adminSession()
    const en = await c.cmd('A1', 'ENABLE QRESYNC')
    expect(en.status).toBe('OK')
    expect(lineMatching(en, /^\* ENABLED/)).toBe('* ENABLED QRESYNC')

    const sel = await selectBox(c, 'QBox', 'A2')
    uv = sel.info.uidvalidity
    expect(sel.info.exists).toBe(3)

    // flag change on uid 2 (client will know about this state)
    const st2 = await c.cmd('A3', 'UID STORE 2 +FLAGS (\\Seen)')
    expect(lineMatching(st2, /^\* 2 FETCH /)).toContain('MODSEQ (')
    const hA = numMatch(lineMatching(await c.cmd('A4', 'STATUS QBox (HIGHESTMODSEQ)'), /^\* STATUS /), /HIGHESTMODSEQ (\d+)/)

    // expunge uid 3: QRESYNC session gets VANISHED (no EARLIER) + HIGHESTMODSEQ on OK
    await c.cmd('A5', 'UID STORE 3 +FLAGS.SILENT (\\Deleted)')
    const exp = await c.cmd('A6', 'UID EXPUNGE 3')
    expect(exp.status).toBe('OK')
    expect(lineMatching(exp, /^\* VANISHED /)).toBe('* VANISHED 3')
    expect(exp.lines.some((l) => l.endsWith(' EXPUNGE'))).toBe(false)
    expect(exp.tagged).toContain('[HIGHESTMODSEQ')

    // an external (non-IMAP) flag change is picked up on NOOP and announced
    const qbox = await storage.folders.findFolder(adminId, 'QBox')
    const qlist = await storage.messages.list(adminId, { folder: qbox!.id, limit: 10 })
    const qmsg1 = qlist.items.find((m) => m.subject === 'qbox 1')
    expect(qmsg1).toBeTruthy()
    await storage.messages.setState(adminId, qmsg1!.id, { read: true })
    const noop = await c.cmd('A7', 'NOOP')
    const flagLine = lineMatching(noop, /^\* 1 FETCH /)
    expect(flagLine).toContain('UID 1')
    expect(flagLine).toContain('FLAGS (\\Seen)')
    expect(flagLine).toContain('MODSEQ (')
    c.close()

    // A reconnecting QRESYNC client with the modseq from before the expunge/flag change
    const c2 = await adminSession()
    await c2.cmd('B1', 'ENABLE QRESYNC')
    const rs = await c2.cmd('B2', `SELECT QBox (QRESYNC (${uv} ${hA}))`)
    expect(rs.status, rs.tagged).toBe('OK')
    expect(lineMatching(rs, /^\* \d+ EXISTS$/)).toBe('* 2 EXISTS')
    expect(lineMatching(rs, /^\* VANISHED \(EARLIER\) /)).toBe('* VANISHED (EARLIER) 3')
    const upd = rs.lines.filter((l) => l.startsWith('* ') && l.includes(' FETCH '))
    expect(upd).toHaveLength(1)
    expect(upd[0]).toContain('UID 1')
    expect(upd[0]).toContain('FLAGS (\\Seen)')
    expect(upd[0]).toContain('MODSEQ (')
    expect(upd[0]).not.toContain('UID 2')
    // VANISHED (EARLIER) precedes FETCH updates
    expect(rs.lines.findIndex((l) => l.includes('VANISHED (EARLIER)'))).toBeLessThan(rs.lines.findIndex((l) => l.includes('FETCH')))

    // UID FETCH ... (CHANGEDSINCE <modseq> VANISHED) reports vanished UIDs before FETCH data
    const vf = await c2.cmd('B3', `UID FETCH 1:* (FLAGS) (CHANGEDSINCE ${hA} VANISHED)`)
    expect(vf.status, vf.tagged).toBe('OK')
    const vfLines = vf.lines.filter((l) => l.includes('VANISHED') || l.includes('FETCH'))
    expect(vfLines[0]).toBe('* VANISHED (EARLIER) 3')
    expect(vfLines[1]).toContain('UID 1')

    // known-uids filter excludes both the vanished uid and unrelated flag changes
    c2.close()
    const c3 = await adminSession()
    await c3.cmd('C1', 'ENABLE QRESYNC')
    const known = await c3.cmd('C2', `SELECT QBox (QRESYNC (${uv} ${hA} 2))`)
    expect(known.status).toBe('OK')
    expect(known.lines.some((l) => l.includes('VANISHED'))).toBe(false)
    expect(known.lines.some((l) => l.startsWith('* ') && l.includes(' FETCH '))).toBe(false)

    // sequence match data is accepted and still reports the vanished uid above the floor
    const smd = await c3.cmd('C3', `SELECT QBox (QRESYNC (${uv} ${hA} 1:* (1:2 1:2)))`)
    expect(smd.status, smd.tagged).toBe('OK')
    expect(lineMatching(smd, /^\* VANISHED \(EARLIER\) /)).toBe('* VANISHED (EARLIER) 3')
    c3.close()

    // UIDVALIDITY mismatch → normal SELECT, no VANISHED/FETCH, tagged mentions mismatch
    const c4 = await adminSession()
    await c4.cmd('D1', 'ENABLE QRESYNC')
    const mis = await c4.cmd('D2', `SELECT QBox (QRESYNC (${uv + 1} ${hA}))`)
    expect(mis.status, mis.tagged).toBe('OK')
    expect(mis.lines.some((l) => l.includes('VANISHED'))).toBe(false)
    expect(mis.lines.some((l) => l.startsWith('* ') && l.includes(' FETCH '))).toBe(false)
    expect(mis.tagged).toContain('UIDVALIDITY mismatch')
    c4.close()

    // QRESYNC SELECT parameter without ENABLE QRESYNC is a syntax/state error
    const c5 = await adminSession()
    const bad = await c5.cmd('E1', `SELECT QBox (QRESYNC (${uv} ${hA}))`)
    expect(bad.status).toBe('BAD')
    c5.close()

    // malformed QRESYNC parameters are BAD
    const c6 = await adminSession()
    await c6.cmd('F1', 'ENABLE QRESYNC')
    expect((await c6.cmd('F2', 'SELECT QBox (QRESYNC (notanumber 1))')).status).toBe('BAD')
    expect((await c6.cmd('F3', 'SELECT QBox (QRESYNC (1))')).status).toBe('BAD')
    c6.close()
  }, 30_000)

  it('ENABLE is rejected in selected state; CONDSTORE-only ENABLE is accepted', async () => {
    const c = await adminSession()
    const en = await c.cmd('A1', 'ENABLE CONDSTORE WHATEVER')
    expect(en.status).toBe('OK')
    expect(lineMatching(en, /^\* ENABLED/)).toBe('* ENABLED CONDSTORE')
    await selectBox(c, 'INBOX', 'A2')
    expect((await c.cmd('A3', 'ENABLE QRESYNC')).status).toBe('BAD')
    c.close()
  })

  it('QRESYNC MOVE emits VANISHED and COPY/MOVE return COPYUID without UID prefix', async () => {
    const c = await adminSession()
    expect((await c.cmd('A0', 'CREATE CopyBox')).status).toBe('OK')
    await c.cmd('A1', 'ENABLE QRESYNC')
    await selectBox(c, 'QBox', 'A2')
    // plain (non-UID) MOVE: COPYUID + VANISHED instead of EXPUNGE
    const mv = await c.cmd('A3', 'MOVE 1 "CopyBox"')
    expect(mv.status, mv.tagged).toBe('OK')
    expect(mv.tagged).toMatch(/\[COPYUID \d+ \d+ \d+\]/)
    expect(lineMatching(mv, /^\* VANISHED /)).toMatch(/^\* VANISHED \d+$/)
    expect(mv.lines.some((l) => l.endsWith(' EXPUNGE'))).toBe(false)

    // plain COPY returns COPYUID as well
    const cp = await c.cmd('A4', 'COPY 1 "CopyBox"')
    expect(cp.status, cp.tagged).toBe('OK')
    expect(cp.tagged).toMatch(/\[COPYUID \d+ \d+ \d+\]/)
    c.close()
  })
})