// IMAP server suite: real listener over node:net against bootstrapped SQLite
// storage (same pattern as the POP3 suite). Fixtures are inserted straight via
// FileStore + MessageStore so FETCH byte expectations match stored raw EML.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStorage, type StorageHandles } from '../../storage/index.js'
import { newId } from '../../storage/ids.js'
import type { StoredMessageMeta } from '../../contracts.js'
import { createEventBus, type InProcessEventBus } from '../../core/eventbus.js'
import { ingestMessage } from '../../smtp/ingest.js'
import { ImapListener } from '../index.js'
import { encodeUtf7 } from '../utf7.js'
import { ImapTestClient, quote, type CommandResponse } from './helpers/imap-client.js'

const quietLogger = {
  info: (..._args: unknown[]) => {},
  warn: (..._args: unknown[]) => {},
  error: (...args: unknown[]) => {
    if (process.env.IMAP_TEST_DEBUG) console.error('[imap error]', ...args)
  },
}

const ADMIN_EMAIL = 'imap-admin@example.com'
const ADMIN_PASSWORD = '***'
const LIMITED_EMAIL = 'imap-limited@example.com'
const LIMITED_PASSWORD = '***'
const OFF_EMAIL = 'imap-off@example.com'
const OFF_PASSWORD = '***'
const ANON_PASSWORD = '***'

let dir = ''
let storage: StorageHandles
let bus: InProcessEventBus
let imap: ImapListener
let port = 0
let adminId = ''

interface Fixture {
  id: string
  raw: Buffer
  subject: string
  from: string
  to: string[]
  cc: string[]
  messageId: string
  receivedAt: string
  headers: Record<string, string>
}

const fixtures: Fixture[] = []

function buildFixtures(): void {
  const raw1 = Buffer.from(
    [
      'From: Alice <alice@example.com>',
      'To: bob@example.com',
      'Subject: plain one',
      'Message-ID: <fix1@mailcollect.test>',
      'Date: Thu, 01 Jan 2026 10:00:00 +0000',
      '',
      'first line',
      'second line',
      '',
    ].join('\r\n'),
    'utf8',
  )
  const raw2 = Buffer.from(
    [
      'From: Carol <carol@example.com>',
      'To: bob@example.com',
      'Cc: dave@example.com',
      'Subject: Ünïcödé — Sübjéct ✓',
      'Message-ID: <fix2@mailcollect.test>',
      'Content-Type: multipart/mixed; boundary="BOUND2"',
      '',
      'preamble',
      '--BOUND2',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'body part one',
      '--BOUND2',
      'Content-Type: application/pdf; name="doc.pdf"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="doc.pdf"',
      '',
      'QUJD',
      '--BOUND2--',
      '',
    ].join('\r\n'),
    'utf8',
  )
  const raw3 = Buffer.from(
    [
      'From: dots@example.com',
      'To: bob@example.com',
      'Subject: dot framing',
      'Message-ID: <fix3@mailcollect.test>',
      '',
      'body 1',
      '.leading dot line',
      'body 3',
      '',
    ].join('\r\n'),
    'utf8',
  )
  fixtures.push(
    {
      id: newId('msg'),
      raw: raw1,
      subject: 'plain one',
      from: 'alice@example.com',
      to: ['bob@example.com'],
      cc: [],
      messageId: '<fix1@mailcollect.test>',
      receivedAt: '2026-01-01T10:00:00.000Z',
      headers: { from: 'Alice <alice@example.com>', subject: 'plain one', 'message-id': '<fix1@mailcollect.test>' },
    },
    {
      id: newId('msg'),
      raw: raw2,
      subject: 'Ünïcödé — Sübjéct ✓',
      from: 'carol@example.com',
      to: ['bob@example.com'],
      cc: ['dave@example.com'],
      messageId: '<fix2@mailcollect.test>',
      receivedAt: '2026-01-01T10:01:00.000Z',
      headers: { from: 'Carol <carol@example.com>', subject: 'Ünïcödé — Sübjéct ✓', 'message-id': '<fix2@mailcollect.test>' },
    },
    {
      id: newId('msg'),
      raw: raw3,
      subject: 'dot framing',
      from: 'dots@example.com',
      to: ['bob@example.com'],
      cc: [],
      messageId: '<fix3@mailcollect.test>',
      receivedAt: '2026-01-01T10:02:00.000Z',
      headers: { from: 'dots@example.com', subject: 'dot framing', 'message-id': '<fix3@mailcollect.test>' },
    },
  )
}

async function seedFixtures(): Promise<void> {
  for (const f of fixtures) {
    const rawPath = await storage.files.saveRaw(f.id, f.raw)
    const meta: StoredMessageMeta = {
      id: f.id,
      rawPath,
      receivedAt: f.receivedAt,
      from: f.from,
      to: f.to,
      cc: f.cc,
      bcc: [],
      subject: f.subject,
      messageId: f.messageId,
      inReplyTo: null,
      references: [],
      size: f.raw.length,
      snippet: f.subject,
      attachments: [],
      bodyText: f.raw.toString('utf8'),
      headers: f.headers,
    }
    await storage.messages.insert(meta)
  }
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'mc-imap-'))
  buildFixtures()
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  await storage.users.createUser({ email: LIMITED_EMAIL, password: LIMITED_PASSWORD })
  const off = await storage.users.createUser({ email: OFF_EMAIL, password: OFF_PASSWORD })
  await storage.users.updateUser(off.id, { enabled: false })
  const admin = await storage.users.getUserByEmail(ADMIN_EMAIL)
  adminId = admin?.id ?? ''
  await storage.folders.ensureSystemFolders(adminId)
  await seedFixtures()
  bus = createEventBus(quietLogger)
  imap = new ImapListener({
    host: '127.0.0.1',
    port: 0,
    storage,
    bus,
    logger: quietLogger,
    anonymousPassword: ANON_PASSWORD,
    maxMessageSize: 64 * 1024,
  })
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

async function selectInbox(c: ImapTestClient, tag = 'S1'): Promise<CommandResponse> {
  const r = await c.cmd(tag, 'SELECT INBOX')
  expect(r.status, r.tagged).toBe('OK')
  return r
}

describe('greeting, capabilities, ID, LOGOUT', () => {
  it('greets with a CAPABILITY code and lists the supported feature set', async () => {
    const c = await ImapTestClient.connect(port)
    expect(c.greeting).toContain('* OK [CAPABILITY')
    expect(c.greeting).toContain('IMAP4rev1')
    const cap = await c.cmd('A1', 'CAPABILITY')
    expect(cap.status).toBe('OK')
    const capLine = lineMatching(cap, /^\* CAPABILITY /)
    for (const name of ['IMAP4rev1', 'IDLE', 'UIDPLUS', 'MOVE', 'SPECIAL-USE', 'LITERAL+', 'UNSELECT', 'NAMESPACE', 'ID', 'SASL-IR', 'AUTH=PLAIN']) {
      expect(capLine).toContain(name)
    }
    expect(capLine).toContain('ESEARCH')
    expect(capLine).toContain('CONDSTORE')
    expect(capLine).toContain('QRESYNC')
    expect(capLine).toContain('ENABLE')
    expect(capLine).not.toContain('STARTTLS')

    const id = await c.cmd('A2', 'ID ("name" "test-client")')
    expect(id.status).toBe('OK')
    expect(lineMatching(id, /^\* ID /)).toContain('"mailcollect"')

    const stls = await c.cmd('A3', 'STARTTLS')
    expect(stls.status).toBe('NO')

    const unknown = await c.cmd('A4', 'FROBNICATE')
    expect(unknown.status).toBe('BAD')

    const out = await c.cmd('A5', 'LOGOUT')
    expect(out.status).toBe('OK')
    expect(lineMatching(out, /^\* BYE /)).toContain('logging out')
    await expect(c.rawLine(300)).rejects.toThrow()
  })

  it('refuses pre-auth mailbox commands and tolerates bare NOOP', async () => {
    const c = await ImapTestClient.connect(port)
    for (const cmd of ['SELECT INBOX', 'LIST "" "*"', 'STATUS INBOX (MESSAGES)', 'FETCH 1 (FLAGS)', 'NAMESPACE']) {
      const r = await c.cmd('P1', cmd)
      expect(r.status, cmd).toBe('NO')
    }
    expect((await c.cmd('P2', 'NOOP')).status).toBe('OK')
    c.close()
  })
})

describe('authentication', () => {
  it('LOGIN: bad password, unknown user and disabled user are refused; case-insensitive email works', async () => {
    const c = await ImapTestClient.connect(port)
    const bad = await c.cmd('A1', `LOGIN ${quote(ADMIN_EMAIL)} "wrong-password"`)
    expect(bad.status).toBe('NO')
    expect(bad.tagged).toContain('AUTHENTICATIONFAILED')
    expect((await c.cmd('A2', 'LOGIN nobody@example.com "x"')).status).toBe('NO')
    expect((await c.cmd('A3', `LOGIN ${quote(OFF_EMAIL)} ${quote(OFF_PASSWORD)}`)).status).toBe('NO')

    const ok = await c.cmd('A4', `LOGIN ${quote('IMAP-Admin@Example.com')} ${quote(ADMIN_PASSWORD)}`)
    expect(ok.status).toBe('OK')
    expect(ok.tagged).toContain('[CAPABILITY')
    // LOGIN in authenticated state is a state error
    expect((await c.cmd('A5', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)).status).toBe('BAD')
    expect((await c.cmd('A6', 'NAMESPACE')).status).toBe('OK')
    expect((await c.cmd('A7', 'LOGOUT')).status).toBe('OK')

    // a regular user with no visibility rules sees an empty mailbox
    const lim = await ImapTestClient.connect(port)
    await lim.login(LIMITED_EMAIL, LIMITED_PASSWORD)
    const limSel = await lim.cmd('A1', 'SELECT INBOX')
    expect(limSel.status).toBe('OK')
    expect(lineMatching(limSel, /EXISTS$/)).toBe('* 0 EXISTS')
    lim.close()
  })

  it('LOGIN accepts a password carried as an IMAP literal', async () => {
    const c = await ImapTestClient.connect(port)
    const r = await c.cmdWithLiteral('T1', `LOGIN ${quote(ADMIN_EMAIL)}`, ADMIN_PASSWORD)
    expect(r.status, r.tagged).toBe('OK')
    c.close()
  })

  it('AUTHENTICATE PLAIN works with SASL-IR and with a continuation line', async () => {
    const c = await ImapTestClient.connect(port)
    const b64 = Buffer.from(`\u0000${ADMIN_EMAIL}\u0000${ADMIN_PASSWORD}`, 'utf8').toString('base64')
    const r1 = await c.cmd('A1', `AUTHENTICATE PLAIN ${b64}`)
    expect(r1.status, r1.tagged).toBe('OK')
    c.close()

    const c2 = await ImapTestClient.connect(port)
    c2.write('A1 AUTHENTICATE PLAIN\r\n')
    const cont = await c2.rawLine()
    expect(cont.startsWith('+')).toBe(true)
    c2.write(`${b64}\r\n`)
    const r2 = await c2.readResponse('A1')
    expect(r2.status, r2.tagged).toBe('OK')

    // AUTHENTICATE in authenticated state is a state error (BAD, RFC 3501 §6.2)
    const badMech = await c2.cmd('A2', 'AUTHENTICATE CRAM-MD5')
    expect(badMech.status).toBe('BAD')
    c2.close()

    const c4 = await ImapTestClient.connect(port)
    const unsupported = await c4.cmd('A1', 'AUTHENTICATE CRAM-MD5')
    expect(unsupported.status).toBe('NO')
    expect(unsupported.tagged).toContain('CANNOT')
    c4.close()

    const c3 = await ImapTestClient.connect(port)
    const badCreds = Buffer.from('\u0000nobody@example.com\u0000nope', 'utf8').toString('base64')
    expect((await c3.cmd('A1', `AUTHENTICATE PLAIN ${badCreds}`)).status).toBe('NO')
    c3.close()
  })

  it('anonymous identity logs in with the shared env credential only', async () => {
    const c = await ImapTestClient.connect(port)
    expect((await c.cmd('A1', 'LOGIN anonymous "wrong"')).status).toBe('NO')
    const ok = await c.cmd('A2', `LOGIN anonymous ${quote(ANON_PASSWORD)}`)
    expect(ok.status, ok.tagged).toBe('OK')
    const list = await c.cmd('A3', 'LIST "" "*"')
    expect(lineMatching(list, /^\* LIST .* "INBOX"$/)).toBeTruthy()
    expect((await c.cmd('A4', 'SELECT INBOX')).status).toBe('OK')
    c.close()
  })

  it('throttles repeated failed logins per IP without locking out valid logins', async () => {
    const guarded = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger })
    const guardedPort = (await guarded.start()).port
    try {
      const c = await ImapTestClient.connect(guardedPort)
      for (let i = 0; i < 10; i++) {
        const r = await c.cmd(`T${i}`, `LOGIN ${quote(ADMIN_EMAIL)} "wrong-${String(i)}"`, 10_000)
        expect(r.status).toBe('NO')
      }
      const t11 = Date.now()
      const r11 = await c.cmd('T11', `LOGIN ${quote(ADMIN_EMAIL)} "wrong-11"`, 10_000)
      expect(r11.status).toBe('NO')
      expect(Date.now() - t11).toBeGreaterThanOrEqual(180)
      const ok = await c.cmd('T12', `LOGIN ${quote(ADMIN_EMAIL)} ${quote(ADMIN_PASSWORD)}`)
      expect(ok.status).toBe('OK')
      c.close()
    } finally {
      await guarded.stop()
    }
  })
})

describe('LIST / LSUB and mailbox management', () => {
  it('lists INBOX, Starred (\\Flagged), Archive (\\Archive) and the empty reference response', async () => {
    const c = await adminSession()
    const list = await c.cmd('A1', 'LIST "" "*"')
    expect(list.status).toBe('OK')
    expect(lineMatching(list, /^\* LIST .* "INBOX"/)).toContain('\\HasNoChildren')
    expect(lineMatching(list, /^\* LIST .* "Starred"/)).toContain('\\Flagged')
    expect(lineMatching(list, /^\* LIST .* "Archive"/)).toContain('\\Archive')
    expect(list.lines.filter((l) => l.startsWith('* LIST')).every((l) => l.includes('"/"'))).toBe(true)

    const empty = await c.cmd('A2', 'LIST "" ""')
    expect(lineMatching(empty, /^\* LIST /)).toBe('* LIST (\\Noselect) "/" ""')

    const inboxOnly = await c.cmd('A3', 'LIST "" "IN*"')
    expect(inboxOnly.lines.filter((l) => l.startsWith('* LIST'))).toHaveLength(1)
    c.close()
  })

  it('CREATE / SUBSCRIBE / RENAME / DELETE with IMAP error codes', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'CREATE Work')).status).toBe('OK')
    // new mailboxes are not subscribed until SUBSCRIBE (LIST sees them, LSUB does not)
    const lsubBefore = await c.cmd('A2', 'LSUB "" "*"')
    expect(lsubBefore.lines.some((l) => l.includes('"Work"'))).toBe(false)
    expect(lsubBefore.lines.some((l) => l.includes('"INBOX"'))).toBe(true)
    const listAfter = await c.cmd('A3', 'LIST "" "Work"')
    expect(listAfter.lines.some((l) => l.includes('"Work"'))).toBe(true)

    expect((await c.cmd('A4', 'SUBSCRIBE Work')).status).toBe('OK')
    const lsubAfter = await c.cmd('A5', 'LSUB "" "*"')
    expect(lsubAfter.lines.some((l) => l.includes('"Work"'))).toBe(true)
    expect((await c.cmd('A6', 'UNSUBSCRIBE Work')).status).toBe('OK')
    expect((await c.cmd('A7', 'LSUB "" "*"')).lines.some((l) => l.includes('"Work"'))).toBe(false)

    const dup = await c.cmd('A8', 'CREATE work')
    expect(dup.status).toBe('NO')
    expect(dup.tagged).toContain('ALREADYEXISTS')
    expect((await c.cmd('A9', 'CREATE inbox')).tagged).toContain('ALREADYEXISTS')
    expect((await c.cmd('A10', 'CREATE "bad/"')).tagged).toContain('CANNOT')

    expect((await c.cmd('A11', 'RENAME Work Projects')).status).toBe('OK')
    const renamed = await c.cmd('A12', 'LIST "" "*"')
    expect(renamed.lines.some((l) => l.includes('"Projects"'))).toBe(true)
    expect(renamed.lines.some((l) => l.includes('"Work"'))).toBe(false)
    expect((await c.cmd('A13', 'RENAME Nope Other')).tagged).toContain('NONEXISTENT')
    expect((await c.cmd('A14', 'RENAME Projects INBOX')).tagged).toContain('ALREADYEXISTS')
    expect((await c.cmd('A15', 'RENAME INBOX Other')).tagged).toContain('CANNOT')
    expect((await c.cmd('A16', 'DELETE INBOX')).tagged).toContain('CANNOT')
    expect((await c.cmd('A17', 'DELETE Projects')).status).toBe('OK')
    expect((await c.cmd('A18', 'DELETE Projects')).tagged).toContain('NONEXISTENT')

    // non-ASCII mailbox names travel as modified UTF-7
    const unicodeWire = encodeUtf7('Wörk')
    expect((await c.cmd('A19', `CREATE ${quote(unicodeWire)}`)).status).toBe('OK')
    const uList = await c.cmd('A20', 'LIST "" "*"')
    expect(uList.lines.some((l) => l.includes(quote(unicodeWire)))).toBe(true)
    expect((await c.cmd('A21', `SELECT ${quote(unicodeWire)}`)).status).toBe('OK')
    expect((await c.cmd('A22', 'UNSELECT')).status).toBe('OK')
    expect((await c.cmd('A23', `DELETE ${quote(unicodeWire)}`)).status).toBe('OK')
    c.close()
  })
})

describe('SELECT / EXAMINE / STATUS', () => {
  it('SELECT reports EXISTS, flags, UIDVALIDITY, UIDNEXT, UNSEEN; STATUS reports counts', async () => {
    const c = await adminSession()
    const st = await c.cmd('A1', 'STATUS INBOX (MESSAGES RECENT UIDNEXT UIDVALIDITY UNSEEN)')
    expect(st.status).toBe('OK')
    const statusLine = lineMatching(st, /^\* STATUS /)
    expect(statusLine).toContain('MESSAGES 3')
    expect(statusLine).toContain('RECENT 0')
    expect(statusLine).toContain('UNSEEN 3')
    expect(statusLine).toMatch(/UIDNEXT 4/)
    expect(statusLine).toMatch(/UIDVALIDITY \d+/)

    const sel = await c.cmd('A2', 'SELECT INBOX')
    expect(sel.status).toBe('OK')
    expect(sel.tagged).toContain('[READ-WRITE]')
    expect(lineMatching(sel, /^\* \d+ EXISTS$/)).toBe('* 3 EXISTS')
    expect(lineMatching(sel, /^\* 0 RECENT$/)).toBe('* 0 RECENT')
    expect(lineMatching(sel, /^\* FLAGS /)).toContain('\\Deleted')
    expect(lineMatching(sel, /^\* OK \[PERMANENTFLAGS /)).toContain('\\Seen \\Flagged \\Deleted')
    expect(lineMatching(sel, /UIDVALIDITY/)).toMatch(/UIDVALIDITY \d+/)
    expect(lineMatching(sel, /UIDNEXT/)).toContain('UIDNEXT 4')
    expect(lineMatching(sel, /UNSEEN/)).toContain('UNSEEN 1')

    const ex = await c.cmd('A3', 'EXAMINE INBOX')
    expect(ex.status).toBe('OK')
    expect(ex.tagged).toContain('[READ-ONLY]')
    expect(lineMatching(ex, /\[PERMANENTFLAGS/)).toContain('()')

    expect((await c.cmd('A4', 'SELECT "NoSuchBox"')).tagged).toContain('NONEXISTENT')
    // UNSELECT leaves authenticated state; commands now need a mailbox
    expect((await c.cmd('A5', 'UNSELECT')).status).toBe('OK')
    expect((await c.cmd('A6', 'FETCH 1 (FLAGS)')).status).toBe('BAD')
    expect((await c.cmd('A7', 'SELECT INBOX')).status).toBe('OK')
    expect((await c.cmd('A8', 'CLOSE')).status).toBe('OK')
    expect((await c.cmd('A9', 'FETCH 1 (FLAGS)')).status).toBe('BAD')
    c.close()
  })

  it('INBOX view hides archived messages while the Archive mailbox shows them', async () => {
    const c = await adminSession()
    const archive = await storage.folders.findFolder(adminId, 'archive')
    expect(archive).not.toBeNull()
    await storage.messages.setFolder(adminId, fixtures[1]!.id, archive!.id, true)
    try {
      const sel = await selectInbox(c)
      expect(lineMatching(sel, /EXISTS$/)).toBe('* 2 EXISTS')
      const uids = await c.cmd('A1', 'UID FETCH 1:* (UID)')
      expect(uids.lines.join('\n')).not.toContain('UID 2')
      const archSel = await c.cmd('A2', 'SELECT Archive')
      expect(lineMatching(archSel, /EXISTS$/)).toBe('* 1 EXISTS')
      expect((await c.cmd('A3', 'UID FETCH 1 (UID)')).lines.join('\n')).toContain('UID 1')
    } finally {
      await storage.messages.setFolder(adminId, fixtures[1]!.id, archive!.id, false)
    }
    const restored = await selectInbox(c, 'A4')
    expect(lineMatching(restored, /EXISTS$/)).toBe('* 3 EXISTS')
    // the restored message kept its original UID (stable across label hide/show)
    expect((await c.cmd('A5', 'UID FETCH 2 (UID)')).lines.join('\n')).toContain('UID 2')
    c.close()
  })
})

describe('FETCH', () => {
  it('returns metadata items and sets \\Seen on non-peek body fetches', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const f = fixtures[0]!
    const r = await c.cmd('A1', 'UID FETCH 1 (UID FLAGS RFC822.SIZE INTERNALDATE ENVELOPE)')
    expect(r.status).toBe('OK')
    const line = lineMatching(r, /^\* 1 FETCH /)
    expect(line).toContain('UID 1')
    expect(line).toContain('FLAGS ()')
    expect(line).toContain(`RFC822.SIZE ${f.raw.length}`)
    expect(line).toContain('INTERNALDATE "01-Jan-2026 10:00:00 +0000"')
    expect(line).toContain('ENVELOPE (')
    expect(line).toContain('"plain one"')
    expect(line).toContain('(NIL NIL "alice" "example.com")')
    expect(line).toContain('(NIL NIL "bob" "example.com")')
    expect(line).toContain('"<fix1@mailcollect.test>"')

    const body = await c.cmd('A2', 'UID FETCH 1 (BODY[])')
    expect(body.status).toBe('OK')
    expect(body.literals).toHaveLength(1)
    expect(body.literals[0]!.equals(f.raw)).toBe(true)
    const state = await storage.messages.state(adminId, f.id)
    expect(state?.read).toBe(true)
    const flags = await c.cmd('A3', 'UID FETCH 1 (FLAGS)')
    expect(lineMatching(flags, /^\* 1 FETCH /)).toContain('FLAGS (\\Seen)')
    c.close()
  })

  it('peek fetches, header fields, partials and non-multipart sections', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const f3 = fixtures[2]!
    const headerEnd = f3.raw.indexOf('\r\n\r\n') + 4
    const header = f3.raw.subarray(0, headerEnd)
    const body = f3.raw.subarray(headerEnd)

    const h = await c.cmd('A1', 'UID FETCH 3 (BODY.PEEK[HEADER])')
    expect(h.literals[0]!.equals(header)).toBe(true)
    const t = await c.cmd('A2', 'UID FETCH 3 (BODY.PEEK[TEXT])')
    expect(t.literals[0]!.equals(body)).toBe(true)
    const s1 = await storage.messages.state(adminId, f3.id)
    expect(s1?.read ?? false).toBe(false)

    const hf = await c.cmd('A3', 'UID FETCH 3 (BODY.PEEK[HEADER.FIELDS (Subject From)])')
    const hfText = hf.literals[0]!.toString('utf8')
    expect(hfText).toContain('From: dots@example.com')
    expect(hfText).toContain('Subject: dot framing')
    expect(hfText).not.toContain('To:')
    expect(hfText.endsWith('\r\n\r\n')).toBe(true)

    const hfn = await c.cmd('A4', 'UID FETCH 3 (BODY.PEEK[HEADER.FIELDS.NOT (From To Subject)])')
    expect(hfn.literals[0]!.toString('utf8')).toBe('Message-ID: <fix3@mailcollect.test>\r\n\r\n')

    const partial = await c.cmd('A5', 'UID FETCH 3 (BODY.PEEK[]<0.10>)')
    expect(partial.literals[0]!.equals(f3.raw.subarray(0, 10))).toBe(true)
    expect(lineMatching(partial, /^\* 3 FETCH /)).toContain('BODY[]<0>')

    const part1 = await c.cmd('A6', 'UID FETCH 3 (BODY.PEEK[1])')
    expect(part1.literals[0]!.equals(body)).toBe(true)

    const rfc = await c.cmd('A7', 'UID FETCH 3 RFC822.HEADER')
    expect(rfc.literals[0]!.equals(header)).toBe(true)

    const macro = await c.cmd('A8', 'UID FETCH 3 FAST')
    const macroLine = lineMatching(macro, /^\* 3 FETCH /)
    expect(macroLine).toContain('FLAGS')
    expect(macroLine).toContain('INTERNALDATE')
    expect(macroLine).toContain('RFC822.SIZE')
    expect(macroLine).not.toContain('ENVELOPE')

    // still unread: everything above was PEEK or header-only
    const s2 = await storage.messages.state(adminId, f3.id)
    expect(s2?.read ?? false).toBe(false)
    c.close()
  })

  it('BODYSTRUCTURE and multipart sections', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const r = await c.cmd('A1', 'UID FETCH 2 (BODYSTRUCTURE BODY.PEEK[1] BODY.PEEK[2] BODY.PEEK[2.MIME])')
    expect(r.status).toBe('OK')
    const line = lineMatching(r, /^\* 2 FETCH /)
    expect(line).toContain('"MIXED"')
    expect(line).toContain('"TEXT" "PLAIN" ("CHARSET" "utf-8")')
    expect(line).toContain('"APPLICATION" "PDF"')
    expect(line).toContain('"BASE64"')
    expect(line).toContain('("ATTACHMENT" ("FILENAME" "doc.pdf"))')
    expect(r.literals).toHaveLength(3)
    expect(r.literals[0]!.toString('utf8')).toBe('body part one')
    expect(r.literals[1]!.toString('utf8')).toBe('QUJD')
    expect(r.literals[2]!.toString('utf8')).toContain('Content-Type: application/pdf')

    const bodystruct = await c.cmd('A2', 'UID FETCH 2 (BODY)')
    expect(lineMatching(bodystruct, /^\* 2 FETCH /)).toContain('BODY ((')
    c.close()
  })

  it('rejects malformed sets and unsupported items without crashing', async () => {
    const c = await adminSession()
    await selectInbox(c)
    expect((await c.cmd('A1', 'UID FETCH abc (FLAGS)')).status).toBe('BAD')
    expect((await c.cmd('A2', 'UID FETCH 1 (BOGUS_ITEM)')).status).toBe('BAD')
    expect((await c.cmd('A3', 'UID FETCH 99 (FLAGS)')).status).toBe('OK')
    expect((await c.cmd('A4', 'NOOP')).status).toBe('OK')
    c.close()
  })
})

describe('SEARCH', () => {
  it('evaluates flag, header, body, size, date, boolean and UID keys', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const search = async (keys: string): Promise<string> => {
      const r = await c.cmd('A1', `SEARCH ${keys}`)
      expect(r.status, r.tagged).toBe('OK')
      return lineMatching(r, /^\* SEARCH/)
    }
    // state: uid1 seen, uid2 unseen, uid3 unseen
    expect(await search('ALL')).toBe('* SEARCH 1 2 3')
    expect(await search('UNSEEN')).toBe('* SEARCH 2 3')
    expect(await search('SEEN')).toBe('* SEARCH 1')
    expect(await search('SUBJECT "plain"')).toBe('* SEARCH 1')
    expect(await search('FROM dots')).toBe('* SEARCH 3')
    expect(await search('TO bob')).toBe('* SEARCH 1 2 3')
    expect(await search('CC dave')).toBe('* SEARCH 2')
    expect(await search('BODY "second line"')).toBe('* SEARCH 1')
    expect(await search('TEXT "dot framing"')).toBe('* SEARCH 3')
    expect(await search('HEADER Message-ID "<fix2@mailcollect.test>"')).toBe('* SEARCH 2')
    expect(await search('LARGER 0')).toBe('* SEARCH 1 2 3')
    expect(await search('SMALLER 0')).toBe('* SEARCH')
    expect(await search('SINCE 1-Jan-2026')).toBe('* SEARCH 1 2 3')
    expect(await search('BEFORE 1-Jan-2026')).toBe('* SEARCH')
    expect(await search('ON 1-Jan-2026')).toBe('* SEARCH 1 2 3')
    expect(await search('SINCE 2-Jan-2026')).toBe('* SEARCH')
    expect(await search('NOT SEEN')).toBe('* SEARCH 2 3')
    expect(await search('OR UNSEEN SUBJECT "dot framing"')).toBe('* SEARCH 2 3')
    expect(await search('(UNSEEN SUBJECT "dot")')).toBe('* SEARCH 3')
    expect(await search('1:2')).toBe('* SEARCH 1 2')
    expect(await search('UID 2')).toBe('* SEARCH 2')
    expect(await search('DELETED')).toBe('* SEARCH')
    expect(await search('CHARSET UTF-8 UNSEEN')).toBe('* SEARCH 2 3')

    const uidRes = await c.cmd('A2', 'UID SEARCH UNSEEN')
    expect(lineMatching(uidRes, /^\* SEARCH/)).toBe('* SEARCH 2 3')

    const badCharset = await c.cmd('A3', 'SEARCH CHARSET KOI8-R ALL')
    expect(badCharset.status).toBe('NO')
    expect(badCharset.tagged).toContain('BADCHARSET')
    expect((await c.cmd('A4', 'SEARCH BOGUSKEY')).status).toBe('BAD')
    c.close()
  })
})

describe('STORE flag mapping', () => {
  it('maps \\Seen/\\Flagged to read/starred and syncs the Starred mailbox', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const f3 = fixtures[2]!
    const r = await c.cmd('A1', 'UID STORE 3 +FLAGS (\\Seen \\Flagged)')
    expect(r.status).toBe('OK')
    const line = lineMatching(r, /^\* 3 FETCH /)
    expect(line).toContain('UID 3')
    expect(line).toContain('FLAGS (\\Seen \\Flagged)')
    let state = await storage.messages.state(adminId, f3.id)
    expect(state?.read).toBe(true)
    expect(state?.starred).toBe(true)

    const starred = await c.cmd('A2', 'SELECT Starred')
    expect(lineMatching(starred, /EXISTS$/)).toBe('* 1 EXISTS')
    await c.cmd('A3', 'SELECT INBOX')

    const unflag = await c.cmd('A4', 'UID STORE 3 -FLAGS (\\Flagged)')
    expect(lineMatching(unflag, /^\* 3 FETCH /)).toContain('FLAGS (\\Seen)')
    state = await storage.messages.state(adminId, f3.id)
    expect(state?.starred).toBe(false)
    const starred2 = await c.cmd('A5', 'SELECT Starred')
    expect(lineMatching(starred2, /EXISTS$/)).toBe('* 0 EXISTS')
    await c.cmd('A6', 'SELECT INBOX')

    // .SILENT suppresses the untagged FETCH response
    const silent = await c.cmd('A7', 'UID STORE 3 +FLAGS.SILENT (\\Flagged)')
    expect(silent.status).toBe('OK')
    expect(silent.lines.some((l) => l.includes('FETCH'))).toBe(false)
    state = await storage.messages.state(adminId, f3.id)
    expect(state?.starred).toBe(true)

    // replace form + \Deleted round trip
    const replace = await c.cmd('A8', 'STORE 3 FLAGS (\\Seen \\Flagged \\Deleted)')
    expect(lineMatching(replace, /^\* 3 FETCH /)).toContain('FLAGS (\\Seen \\Flagged \\Deleted)')
    const undel = await c.cmd('A9', 'STORE 3 -FLAGS.SILENT (\\Deleted)')
    expect(undel.status).toBe('OK')
    const flags = await c.cmd('A10', 'UID FETCH 3 (FLAGS)')
    expect(lineMatching(flags, /^\* 3 FETCH /)).toContain('FLAGS (\\Seen \\Flagged)')
    state = await storage.messages.state(adminId, f3.id)
    expect(state?.deleted ?? false).toBe(false)

    // unsupported flags are ignored, not fatal
    const ignored = await c.cmd('A11', 'UID STORE 3 +FLAGS (\\Answered)')
    expect(ignored.status).toBe('OK')
    expect(lineMatching(ignored, /^\* 3 FETCH /)).toContain('FLAGS (\\Seen \\Flagged)')
    c.close()
  })

  it('read-only mailboxes refuse STORE and EXPUNGE', async () => {
    const c = await adminSession()
    const ex = await c.cmd('A1', 'EXAMINE INBOX')
    expect(ex.status).toBe('OK')
    expect((await c.cmd('A2', 'UID STORE 1 +FLAGS (\\Seen)')).tagged).toContain('CLIENTBUG')
    expect((await c.cmd('A3', 'EXPUNGE')).tagged).toContain('CLIENTBUG')
    expect((await c.cmd('A4', 'UID MOVE 1 "Archive"')).tagged).toContain('CLIENTBUG')
    c.close()
  })
})

describe('COPY / MOVE / EXPUNGE', () => {
  it('UID COPY adds membership with COPYUID; UID MOVE expunges from the source', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'CREATE MoveTarget')).status).toBe('OK')
    await selectInbox(c)
    const copy = await c.cmd('A2', 'UID COPY 2 "MoveTarget"')
    expect(copy.status, copy.tagged).toBe('OK')
    expect(copy.tagged).toMatch(/\[COPYUID \d+ 2 1\]/)

    const selDst = await c.cmd('A3', 'SELECT MoveTarget')
    expect(lineMatching(selDst, /EXISTS$/)).toBe('* 1 EXISTS')
    const env = await c.cmd('A4', 'UID FETCH 1 (ENVELOPE)')
    expect(env.literals.length).toBeGreaterThan(0) // unicode subject travels as a literal in ENVELOPE
    const joined = env.lines.join('\n') + env.literals.map((b) => b.toString('utf8')).join('')
    expect(joined).toContain('Ünïcödé')
    c.close()
  })

  it('MOVE removes from source, emits EXPUNGE, and keeps the message in the destination', async () => {
    const c = await adminSession()
    const sel = await selectInbox(c)
    expect(lineMatching(sel, /EXISTS$/)).toBe('* 3 EXISTS')
    const mv = await c.cmd('A1', 'UID MOVE 2 "MoveTarget"')
    expect(mv.status, mv.tagged).toBe('OK')
    expect(mv.tagged).toContain('[COPYUID')
    expect(lineMatching(mv, /EXPUNGE$/)).toBe('* 2 EXPUNGE')
    const after = await c.cmd('A2', 'STATUS INBOX (MESSAGES)')
    expect(lineMatching(after, /^\* STATUS /)).toContain('MESSAGES 2')
    const dst = await c.cmd('A3', 'SELECT "MoveTarget"')
    expect(lineMatching(dst, /EXISTS$/)).toBe('* 1 EXISTS')
    const env = await c.cmd('A4', 'UID FETCH 1 (ENVELOPE)')
    const joined = env.lines.join('\n') + env.literals.map((b) => b.toString('utf8')).join('')
    expect(joined).toContain('Ünïcödé')
    c.close()
  })

  it('EXPUNGE soft-deletes \\Deleted messages and removes them from REST visibility', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'CREATE TrashTest')).status).toBe('OK')
    const msgA = Buffer.from('From: a@example.com\r\nTo: x@example.com\r\nSubject: trash A\r\n\r\nbody A\r\n', 'utf8')
    const msgB = Buffer.from('From: b@example.com\r\nTo: x@example.com\r\nSubject: trash B\r\n\r\nbody B\r\n', 'utf8')
    const appA = await c.cmdWithLiteral('A2', 'APPEND TrashTest', msgA)
    expect(appA.status, appA.tagged).toBe('OK')
    expect(appA.tagged).toMatch(/\[APPENDUID \d+ 1\]/)
    const appB = await c.cmdWithLiteral('A3', 'APPEND TrashTest', msgB)
    expect(appB.status, appB.tagged).toBe('OK')
    expect(appB.tagged).toMatch(/\[APPENDUID \d+ 2\]/)

    const sel = await c.cmd('A4', 'SELECT TrashTest')
    expect(lineMatching(sel, /EXISTS$/)).toBe('* 2 EXISTS')
    await c.cmd('A5', 'UID STORE 1 +FLAGS (\\Deleted)')
    await c.cmd('A6', 'UID STORE 2 +FLAGS.SILENT (\\Deleted)')

    const exp = await c.cmd('A7', 'EXPUNGE')
    expect(exp.status).toBe('OK')
    const expunges = exp.lines.filter((l) => l.startsWith('* ') && l.endsWith(' EXPUNGE'))
    expect(expunges).toEqual(['* 1 EXPUNGE', '* 1 EXPUNGE'])
    const status = await c.cmd('A8', 'STATUS TrashTest (MESSAGES)')
    expect(lineMatching(status, /^\* STATUS /)).toContain('MESSAGES 0')

    // REST/UI side: soft-deleted and no longer visible to the user
    const list = await storage.messages.list(adminId, { limit: 200 })
    expect(list.items.some((m) => m.subject === 'trash A')).toBe(false)
    expect(list.items.some((m) => m.subject === 'trash B')).toBe(false)
    c.close()
  })

  it('UID EXPUNGE limits the deletion; CLOSE expunges silently; UIDs are never reused', async () => {
    const c = await adminSession()
    const m = (n: string): Buffer =>
      Buffer.from(`From: x@example.com\r\nTo: x@example.com\r\nSubject: uid exp ${n}\r\n\r\nbody ${n}\r\n`, 'utf8')
    for (const n of ['1', '2', '3']) {
      const r = await c.cmdWithLiteral('A1', 'APPEND TrashTest', m(n))
      expect(r.status, r.tagged).toBe('OK')
    }
    // uidnext continued past the expunged uids: 3, 4, 5
    const sel = await c.cmd('A2', 'SELECT TrashTest')
    expect(lineMatching(sel, /EXISTS$/)).toBe('* 3 EXISTS')
    expect((await c.cmd('A3', 'UID FETCH 1:* (UID)')).lines.join('\n')).toContain('UID 3')
    expect((await c.cmd('A3', 'STATUS TrashTest (UIDNEXT)')).lines.join('\n')).toContain('UIDNEXT 6')

    await c.cmd('A4', 'UID STORE 3,4 +FLAGS.SILENT (\\Deleted)')
    const part = await c.cmd('A5', 'UID EXPUNGE 3')
    expect(part.status).toBe('OK')
    expect(part.lines.filter((l) => l.endsWith(' EXPUNGE'))).toEqual(['* 1 EXPUNGE'])
    expect(lineMatching(await c.cmd('A6', 'STATUS TrashTest (MESSAGES)'), /^\* STATUS /)).toContain('MESSAGES 2')

    const rest = await c.cmd('A7', 'UID EXPUNGE 1:*')
    expect(rest.status).toBe('OK')
    expect(rest.lines.filter((l) => l.endsWith(' EXPUNGE'))).toEqual(['* 1 EXPUNGE'])
    expect(lineMatching(await c.cmd('A8', 'STATUS TrashTest (MESSAGES)'), /^\* STATUS /)).toContain('MESSAGES 1')

    // CLOSE expunges pending \Deleted silently (no untagged EXPUNGE)
    await c.cmd('A9', 'UID STORE 5 +FLAGS.SILENT (\\Deleted)')
    const close = await c.cmd('A10', 'CLOSE')
    expect(close.status).toBe('OK')
    expect(close.lines.some((l) => l.endsWith(' EXPUNGE'))).toBe(false)
    const check = await c.cmd('A11', 'STATUS TrashTest (MESSAGES)')
    expect(lineMatching(check, /^\* STATUS /)).toContain('MESSAGES 0')

    // next append gets UID 6 — expunged uids are never reused
    const next = await c.cmdWithLiteral('A12', 'APPEND TrashTest', m('next'))
    expect(next.tagged).toMatch(/\[APPENDUID \d+ 6\]/)
    c.close()
  })
})

describe('APPEND', () => {
  it('appends into INBOX (and honours \\Seen), and APPEND to a missing mailbox gets TRYCREATE', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const raw = Buffer.from(
      'From: appender@example.com\r\nTo: both@example.com\r\nSubject: appended one\r\nMessage-ID: <app1@test>\r\n\r\nappended body\r\n',
      'utf8',
    )
    const before = await c.cmd('A0', 'STATUS INBOX (MESSAGES)')
    expect(lineMatching(before, /^\* STATUS /)).toContain('MESSAGES 2')

    const r = await c.cmdWithLiteral('A1', 'APPEND INBOX (\\Seen)', raw)
    expect(r.status, r.tagged).toBe('OK')
    expect(r.tagged).toMatch(/\[APPENDUID \d+ 4\]/)

    const status = await c.cmd('A2', 'STATUS INBOX (MESSAGES UNSEEN)')
    expect(lineMatching(status, /^\* STATUS /)).toContain('MESSAGES 3')
    const fetched = await c.cmd('A3', 'UID FETCH 4 (BODY[] FLAGS)')
    expect(fetched.literals[0]!.equals(raw)).toBe(true)
    expect(fetched.lines.join('\n')).toContain('FLAGS (\\Seen)')

    // visible through the regular store/API path too
    const list = await storage.messages.list(adminId, { limit: 200 })
    expect(list.items.some((m) => m.subject === 'appended one')).toBe(true)

    const missing = await c.cmdWithLiteral('A4', 'APPEND "NoSuchBox"', raw)
    expect(missing.status).toBe('NO')
    expect(missing.tagged).toContain('TRYCREATE')

    // missing literal is a syntax error
    expect((await c.cmd('A5', 'APPEND INBOX')).status).toBe('BAD')
    c.close()
  })

  it('supports LITERAL+ and non-INBOX targets without adding the message to INBOX', async () => {
    const c = await adminSession()
    await selectInbox(c)
    const raw = Buffer.from(
      'From: appender@example.com\r\nTo: target@example.com\r\nSubject: appended target\r\n\r\nbody target\r\n',
      'utf8',
    )
    const before = await c.cmd('A0', 'STATUS INBOX (MESSAGES)')
    expect(lineMatching(before, /^\* STATUS /)).toContain('MESSAGES 3')

    // non-synchronizing literal `{n+}`: no continuation, direct data
    c.write(`A1 APPEND "MoveTarget" (\\Flagged) {${raw.length}+}\r\n`)
    c.write(raw)
    c.write('\r\n')
    const r = await c.readResponse('A1')
    expect(r.status, r.tagged).toBe('OK')
    expect(r.lines.some((l) => l.startsWith('+'))).toBe(false)
    expect(r.tagged).toContain('[APPENDUID')

    const after = await c.cmd('A2', 'STATUS INBOX (MESSAGES)')
    expect(lineMatching(after, /^\* STATUS /)).toContain('MESSAGES 3')
    const dst = await c.cmd('A3', 'STATUS "MoveTarget" (MESSAGES)')
    expect(lineMatching(dst, /^\* STATUS /)).toContain('MESSAGES 2')
    // \Flagged flag from APPEND arrived as the starred flag + Starred membership
    expect(lineMatching(await c.cmd('A4', 'STATUS Starred (MESSAGES)'), /^\* STATUS /)).toContain('MESSAGES 2')
    c.close()
  })

  it('refuses oversize APPEND literals with NO [TOOBIG] and closes the connection', async () => {
    const small = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger, maxMessageSize: 32 })
    const smallPort = (await small.start()).port
    try {
      const c = await ImapTestClient.connect(smallPort)
      await c.login(ADMIN_EMAIL, ADMIN_PASSWORD)
      c.write('A1 APPEND INBOX {100}\r\n')
      const r = await c.readResponse('A1')
      expect(r.status).toBe('NO')
      expect(r.tagged).toContain('TOOBIG')
      await expect(c.rawLine(500)).rejects.toThrow()
    } finally {
      await small.stop()
    }
  })
})

describe('IDLE and live updates', () => {
  it('announces newly ingested mail with EXISTS/RECENT and ends cleanly on DONE', async () => {
    const c = await adminSession()
    const sel = await selectInbox(c)
    expect(lineMatching(sel, /EXISTS$/)).toBe('* 3 EXISTS')

    const cont = await c.idleStart('I1')
    expect(cont).toBe('+ idling')

    const raw = Buffer.from(
      'From: live@example.com\r\nTo: me@example.com\r\nSubject: live arrival\r\nMessage-ID: <live1@test>\r\n\r\nlive body\r\n',
      'utf8',
    )
    await ingestMessage(
      { files: storage.files, messages: storage.messages, bus, logger: quietLogger },
      raw,
      { from: 'live@example.com', rcptTo: [ADMIN_EMAIL] },
    )
    const exists = await c.rawLine(3000)
    expect(exists).toBe('* 4 EXISTS')
    const recent = await c.rawLine(3000)
    expect(recent).toBe('* 1 RECENT')
    const done = await c.idleDone('I1')
    expect(done.status).toBe('OK')
    expect(done.lines.some((l) => l.includes('4 EXISTS'))).toBe(false)

    const fetched = await c.cmd('A1', 'UID FETCH 5 (BODY[])')
    expect(fetched.literals[0]!.equals(raw)).toBe(true)
    c.close()
  })

  it('NOOP re-syncs the selected mailbox for non-IDLE sessions', async () => {
    const c = await adminSession()
    const sel = await selectInbox(c)
    expect(lineMatching(sel, /EXISTS$/)).toBe('* 4 EXISTS')
    const raw = Buffer.from('From: live@example.com\r\nTo: me@example.com\r\nSubject: second live\r\n\r\nbody2\r\n', 'utf8')
    await ingestMessage(
      { files: storage.files, messages: storage.messages, bus, logger: quietLogger },
      raw,
      { from: 'live@example.com', rcptTo: [ADMIN_EMAIL] },
    )
    const noop = await c.cmd('A1', 'NOOP')
    expect(noop.status).toBe('OK')
    expect(noop.lines).toContain('* 5 EXISTS')
    expect(noop.lines).toContain('* 1 RECENT')
    c.close()
  })

  it('IDLE is allowed without a selected mailbox', async () => {
    const c = await adminSession()
    expect(await c.idleStart('I1')).toBe('+ idling')
    const done = await c.idleDone('I1')
    expect(done.status).toBe('OK')
    c.close()
  })
})

describe('robustness', () => {
  it('pipelines commands in order and survives malformed lines', async () => {
    const c = await adminSession()
    c.write('N1 NOOP\r\nN2 NOOP\r\n')
    const r1 = await c.readResponse('N1')
    const r2 = await c.readResponse('N2')
    expect(r1.status).toBe('OK')
    expect(r2.status).toBe('OK')

    const bare = await c.cmd('B1', '')
    expect(bare.status).toBe('BAD')
    expect((await c.cmd('B2', 'SELECT')).status).toBe('BAD')
    expect((await c.cmd('B3', 'NOOP')).status).toBe('OK')
    c.close()
  })

  it('closes connections that send an oversized unterminated line', async () => {
    const c = await ImapTestClient.connect(port)
    c.write('x'.repeat(70_000))
    const line = await c.rawLine(2000)
    expect(line).toContain('BYE')
    await expect(c.rawLine(500)).rejects.toThrow()
  })

  it('enforces the max-connections cap with an immediate BYE', async () => {
    const limited = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger, maxConnections: 1 })
    const limitedPort = (await limited.start()).port
    try {
      const first = await ImapTestClient.connect(limitedPort)
      const second = await ImapTestClient.connect(limitedPort)
      expect(second.greeting).toContain('BYE')
      first.close()
      second.close()
    } finally {
      await limited.stop()
    }
  })

  it('returns NO [CANNOT] for STARTTLS and honours UNSELECT after a failed SELECT', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'SELECT Nope')).status).toBe('NO')
    expect((await c.cmd('A2', 'UNSELECT')).status).toBe('BAD')
    expect((await c.cmd('A3', 'SELECT INBOX')).status).toBe('OK')
    expect((await c.cmd('A4', 'UNSELECT')).status).toBe('OK')
    c.close()
  })
})