// RFC 5256 SORT / THREAD suite + APPEND date-time + SENT* Date-header search.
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

const ADMIN_EMAIL = 'sort-admin@example.com'
const ADMIN_PASSWORD = '***'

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
  fromHeader: string
  to: string[]
  dateHeader: string
  receivedAt: string
  messageId: string
  inReplyTo: string | null
  references: string[]
  headers: Record<string, string>
}

const fixtures: Fixture[] = []

function buildFixtures(): void {
  const defs: Array<{
    subject: string
    from: string
    fromHeader: string
    to: string[]
    dateHeader: string
    receivedAt: string
    messageId: string
    inReplyTo: string | null
    references: string[]
    bodyLen: number
    extraHeaders?: Record<string, string>
  }> = [
    {
      subject: 'Project plan',
      from: 'alice@example.com',
      fromHeader: 'Alice <alice@example.com>',
      to: ['bob@example.com'],
      dateHeader: 'Mon, 05 Jan 2026 10:00:00 +0000',
      receivedAt: '2026-01-05T10:00:00.000Z',
      messageId: '<a@test>',
      inReplyTo: null,
      references: [],
      bodyLen: 10,
    },
    {
      subject: 'Re: Project plan',
      from: 'carol@example.com',
      fromHeader: 'Carol <carol@example.com>',
      to: ['alice@example.com'],
      dateHeader: 'Mon, 05 Jan 2026 10:05:00 +0000',
      receivedAt: '2026-01-05T10:05:00.000Z',
      messageId: '<b@test>',
      inReplyTo: '<a@test>',
      references: ['<a@test>'],
      bodyLen: 40,
      extraHeaders: { 'x-tag': 'keep' },
    },
    {
      subject: 'Re: Project plan',
      from: 'bob@example.com',
      fromHeader: 'Bob <bob@example.com>',
      to: ['alice@example.com'],
      dateHeader: 'Mon, 05 Jan 2026 10:10:00 +0000',
      receivedAt: '2026-01-05T10:10:00.000Z',
      messageId: '<c@test>',
      inReplyTo: '<a@test>',
      references: ['<a@test>'],
      bodyLen: 25,
    },
    {
      subject: 'Re: Re: Project plan',
      from: 'dave@example.com',
      fromHeader: 'Dave <dave@example.com>',
      to: ['carol@example.com'],
      dateHeader: 'Mon, 05 Jan 2026 10:15:00 +0000',
      receivedAt: '2026-01-05T10:15:00.000Z',
      messageId: '<d@test>',
      inReplyTo: '<b@test>',
      references: ['<a@test>', '<b@test>'],
      bodyLen: 15,
      extraHeaders: { 'x-tag': 'keep' },
    },
    {
      subject: 'Other topic',
      from: 'erin@example.com',
      fromHeader: 'Erin <erin@example.com>',
      to: ['bob@example.com'],
      // Date header is a day EARLIER than the receivedAt (SENT* vs SINCE check)
      dateHeader: 'Mon, 05 Jan 2026 09:00:00 +0000',
      receivedAt: '2026-01-06T11:00:00.000Z',
      messageId: '<e@test>',
      inReplyTo: null,
      references: [],
      bodyLen: 50,
    },
    {
      subject: 'Re: Other topic',
      from: 'alice@example.com',
      fromHeader: 'Alice <alice@example.com>',
      to: ['erin@example.com'],
      dateHeader: 'Tue, 06 Jan 2026 09:30:00 +0000',
      receivedAt: '2026-01-06T11:30:00.000Z',
      messageId: '<f@test>',
      inReplyTo: '<e@test>',
      references: ['<e@test>'],
      bodyLen: 5,
    },
  ]
  for (const d of defs) {
    const headerLines = [
      `From: ${d.fromHeader}`,
      `To: ${d.to.join(', ')}`,
      `Subject: ${d.subject}`,
      `Date: ${d.dateHeader}`,
      `Message-ID: ${d.messageId}`,
    ]
    if (d.inReplyTo) headerLines.push(`In-Reply-To: ${d.inReplyTo}`)
    if (d.references.length > 0) headerLines.push(`References: ${d.references.join(' ')}`)
    for (const [k, v] of Object.entries(d.extraHeaders ?? {})) headerLines.push(`${k}: ${v}`)
    const raw = Buffer.from(`${headerLines.join('\r\n')}\r\n\r\n${'x'.repeat(d.bodyLen)}\r\n`, 'utf8')
    const headers: Record<string, string> = {
      from: d.fromHeader,
      to: d.to.join(', '),
      subject: d.subject,
      date: d.dateHeader,
      'message-id': d.messageId,
      ...(d.extraHeaders ?? {}),
    }
    fixtures.push({
      id: newId('msg'),
      raw,
      subject: d.subject,
      from: d.from,
      fromHeader: d.fromHeader,
      to: d.to,
      dateHeader: d.dateHeader,
      receivedAt: d.receivedAt,
      messageId: d.messageId,
      inReplyTo: d.inReplyTo,
      references: d.references,
      headers,
    })
  }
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
      cc: [],
      bcc: [],
      subject: f.subject,
      messageId: f.messageId,
      inReplyTo: f.inReplyTo,
      references: f.references,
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
  dir = mkdtempSync(path.join(tmpdir(), 'mc-imap-sort-'))
  buildFixtures()
  storage = await openStorage(
    { dbUrl: 'sqlite:mailcollect.db', dataDir: dir },
    { logger: quietLogger, bootstrap: true, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD },
  )
  const admin = await storage.users.getUserByEmail(ADMIN_EMAIL)
  adminId = admin?.id ?? ''
  await storage.folders.ensureSystemFolders(adminId)
  await seedFixtures()
  bus = createEventBus(quietLogger)
  imap = new ImapListener({ host: '127.0.0.1', port: 0, storage, bus, logger: quietLogger })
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

describe('SORT (RFC 5256)', () => {
  it('sorts by ARRIVAL, DATE, SIZE, SUBJECT, FROM, TO with REVERSE and tie-breaks', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'SELECT INBOX')).status).toBe('OK')
    const sort = async (criteria: string, extra = 'ALL'): Promise<string> => {
      const r = await c.cmd('A2', `SORT (${criteria}) UTF-8 ${extra}`)
      expect(r.status, r.tagged).toBe('OK')
      return lineMatching(r, /^\* SORT/)
    }
    expect(await sort('ARRIVAL')).toBe('* SORT 1 2 3 4 5 6')
    expect(await sort('REVERSE ARRIVAL')).toBe('* SORT 6 5 4 3 2 1')
    expect(await sort('DATE')).toBe('* SORT 1 2 3 4 5 6')

    // SIZE ascending: raw lengths drive order
    const sizeOrder = fixtures
      .map((f, i) => ({ i: i + 1, len: f.raw.length }))
      .sort((a, b) => a.len - b.len || a.i - b.i)
      .map((x) => x.i)
    expect(await sort('SIZE')).toBe(`* SORT ${sizeOrder.join(' ')}`)
    expect(await sort('REVERSE SIZE')).toBe(`* SORT ${[...sizeOrder].reverse().join(' ')}`)

    // SUBJECT compares base subjects ("other topic" < "project plan"), ties by seq
    expect(await sort('SUBJECT')).toBe('* SORT 5 6 1 2 3 4')
    expect(await sort('REVERSE SUBJECT')).toBe('* SORT 1 2 3 4 5 6')

    // FROM: alice(1,6) bob(3) carol(2) dave(4) erin(5)
    expect(await sort('FROM')).toBe('* SORT 1 6 3 2 4 5')
    // TO: alice(2,3) bob(1,5) carol(4) erin(6)
    expect(await sort('TO')).toBe('* SORT 2 3 1 5 4 6')

    // multi-criterion: SUBJECT then REVERSE ARRIVAL
    expect(await sort('SUBJECT REVERSE ARRIVAL')).toBe('* SORT 6 5 4 3 2 1')

    // search criteria combine with SORT
    expect(await sort('REVERSE ARRIVAL', 'HEADER X-Tag keep')).toBe('* SORT 4 2')
    expect(await sort('ARRIVAL', 'SEEN')).toBe('* SORT')
    expect(await sort('ARRIVAL', 'UNSEEN')).toBe('* SORT 1 2 3 4 5 6')

    const uidSort = await c.cmd('A3', 'UID SORT (REVERSE ARRIVAL) UTF-8 ALL')
    expect(lineMatching(uidSort, /^\* SORT/)).toBe('* SORT 6 5 4 3 2 1')
    c.close()
  })

  it('rejects malformed SORT commands and bad charsets', async () => {
    const c = await adminSession()
    expect((await c.cmd('A0', 'SORT (ARRIVAL) UTF-8 ALL')).status).toBe('BAD') // no mailbox selected
    await c.cmd('A1', 'SELECT INBOX')
    expect((await c.cmd('A2', 'SORT (BOGUS) UTF-8 ALL')).tagged).toContain('BAD')
    expect((await c.cmd('A3', 'SORT () UTF-8 ALL')).status).toBe('BAD')
    expect((await c.cmd('A4', 'SORT (REVERSE) UTF-8 ALL')).status).toBe('BAD')
    expect((await c.cmd('A5', 'SORT (ARRIVAL) UTF-8')).status).toBe('BAD')
    expect((await c.cmd('A6', 'SORT ARRIVAL UTF-8 ALL')).status).toBe('BAD')
    const badCs = await c.cmd('A7', 'SORT (ARRIVAL) KOI8-R ALL')
    expect(badCs.status).toBe('NO')
    expect(badCs.tagged).toContain('BADCHARSET')
    c.close()
  })
})

describe('THREAD (RFC 5256)', () => {
  it('ORDEREDSUBJECT groups base subjects into flat threads ordered by date', async () => {
    const c = await adminSession()
    await c.cmd('A1', 'SELECT INBOX')
    const r = await c.cmd('A2', 'THREAD ORDEREDSUBJECT UTF-8 ALL')
    expect(r.status, r.tagged).toBe('OK')
    // Other topic group (5,6) starts earlier (Date header 09:00) than Project plan (1..4)
    expect(lineMatching(r, /^\* THREAD/)).toBe('* THREAD (5 6)(1 2 3 4)')

    const fromAlice = await c.cmd('A3', 'THREAD ORDEREDSUBJECT UTF-8 FROM alice')
    expect(lineMatching(fromAlice, /^\* THREAD/)).toBe('* THREAD (1)(6)')

    const uidThread = await c.cmd('A4', 'UID THREAD ORDEREDSUBJECT UTF-8 ALL')
    expect(lineMatching(uidThread, /^\* THREAD/)).toBe('* THREAD (5 6)(1 2 3 4)')

    const none = await c.cmd('A5', 'THREAD ORDEREDSUBJECT UTF-8 SEEN')
    expect(lineMatching(none, /^\* THREAD/)).toBe('* THREAD')
    c.close()
  })

  it('REFERENCES nests replies, siblings and grand-children', async () => {
    const c = await adminSession()
    await c.cmd('A1', 'SELECT INBOX')
    const r = await c.cmd('A2', 'THREAD REFERENCES UTF-8 ALL')
    expect(r.status, r.tagged).toBe('OK')
    // Root 5 -> 6; root 1 -> replies 2 (child 4) and 3
    expect(lineMatching(r, /^\* THREAD/)).toBe('* THREAD (5 6)(1 (2 4)(3))')
    const uidThread = await c.cmd('A3', 'UID THREAD REFERENCES UTF-8 ALL')
    expect(lineMatching(uidThread, /^\* THREAD/)).toBe('* THREAD (5 6)(1 (2 4)(3))')

    // search filter narrows the messages in the threads
    const onlyReply = await c.cmd('A4', 'THREAD REFERENCES UTF-8 FROM dave')
    expect(lineMatching(onlyReply, /^\* THREAD/)).toBe('* THREAD (4)')
    c.close()
  })

  it('REFERENCES renders shared missing parents as nested ghost threads', async () => {
    const c = await adminSession()
    expect((await c.cmd('A0', 'CREATE GhostBox')).status).toBe('OK')
    const raw = (n: string): Buffer =>
      Buffer.from(
        `From: x@example.com\r\nTo: y@example.com\r\nSubject: ghost child ${n}\r\nMessage-ID: <g${n}@test>\r\nIn-Reply-To: <missing@test>\r\nReferences: <missing@test>\r\n\r\nbody ${n}\r\n`,
        'utf8',
      )
    for (const n of ['1', '2']) {
      const app = await c.cmdWithLiteral(`A${n}`, 'APPEND GhostBox', raw(n))
      expect(app.status, app.tagged).toBe('OK')
    }
    expect((await c.cmd('A3', 'SELECT GhostBox')).status).toBe('OK')
    const r = await c.cmd('A4', 'THREAD REFERENCES UTF-8 ALL')
    expect(lineMatching(r, /^\* THREAD/)).toBe('* THREAD ((1)(2))')
    await c.cmd('A5', 'UNSELECT')
    await c.cmd('A6', 'DELETE GhostBox')
    c.close()
  })

  it('rejects malformed THREAD commands', async () => {
    const c = await adminSession()
    expect((await c.cmd('A0', 'THREAD REFERENCES UTF-8 ALL')).status).toBe('BAD') // not selected
    await c.cmd('A1', 'SELECT INBOX')
    expect((await c.cmd('A2', 'THREAD BOGUS UTF-8 ALL')).status).toBe('BAD')
    expect((await c.cmd('A3', 'THREAD REFERENCES KOI8-R ALL')).tagged).toContain('BADCHARSET')
    expect((await c.cmd('A4', 'THREAD REFERENCES UTF-8')).status).toBe('BAD')
    c.close()
  })
})

describe('APPEND date-time and SENT* search', () => {
  it('APPEND honours the client-supplied internal date (converted to UTC)', async () => {
    const c = await adminSession()
    await c.cmd('A1', 'SELECT INBOX')
    const raw = Buffer.from(
      'From: app@example.com\r\nTo: me@example.com\r\nSubject: dated append\r\nMessage-ID: <dated@test>\r\n\r\nbody dated\r\n',
      'utf8',
    )
    const r = await c.cmdWithLiteral('A2', 'APPEND INBOX "01-Feb-2026 08:30:00 +0100"', raw)
    expect(r.status, r.tagged).toBe('OK')
    const uidMatch = /\[APPENDUID \d+ (\d+)\]/.exec(r.tagged)
    expect(uidMatch).not.toBeNull()
    const uid = Number(uidMatch![1])
    const fetched = await c.cmd('A3', `UID FETCH ${uid} (INTERNALDATE)`)
    expect(lineMatching(fetched, /^\* \d+ FETCH /)).toContain('INTERNALDATE "01-Feb-2026 07:30:00 +0000"')
    const status = await c.cmd('A4', 'STATUS INBOX (MESSAGES)')
    expect(lineMatching(status, /^\* STATUS /)).toContain('MESSAGES 7')

    const bad = await c.cmdWithLiteral('A5', 'APPEND INBOX "not-a-date-time"', raw)
    expect(bad.status).toBe('BAD')
    expect(bad.tagged).toContain('date-time')
    c.close()
  })

  it('SENTBEFORE/SENTSINCE/ONSENT use the Date header, not receivedAt', async () => {
    const c = await adminSession()
    await c.cmd('A1', 'SELECT INBOX')
    const search = async (keys: string): Promise<string> => {
      const r = await c.cmd('A2', `SEARCH ${keys}`)
      expect(r.status, r.tagged).toBe('OK')
      return lineMatching(r, /^\* SEARCH/)
    }
    // receivedAt: 1..4 on Jan 5, 5 and 6 on Jan 6 (plus dated append Feb 1 = seq 7)
    expect(await search('SINCE 6-Jan-2026')).toBe('* SEARCH 5 6 7')
    // Date headers: 5 carries Jan 5 09:00, 6 carries Jan 6 09:30, appended is Jan 31 23:30 UTC
    expect(await search('SENTSINCE 6-Jan-2026')).toBe('* SEARCH 6 7')
    expect(await search('SENTBEFORE 6-Jan-2026')).toBe('* SEARCH 1 2 3 4 5')
    expect(await search('SENTON 5-Jan-2026')).toBe('* SEARCH 1 2 3 4 5')
    c.close()
  })

  it('LIST reports \\HasChildren for nested mailboxes', async () => {
    const c = await adminSession()
    expect((await c.cmd('A1', 'CREATE Parent')).status).toBe('OK')
    expect((await c.cmd('A2', 'CREATE Parent/Child')).status).toBe('OK')
    const list = await c.cmd('A3', 'LIST "" "Parent*"')
    expect(lineMatching(list, /^\* LIST .* "Parent"$/)).toContain('\\HasChildren')
    expect(lineMatching(list, /^\* LIST .* "Parent\/Child"$/)).toContain('\\HasNoChildren')
    expect((await c.cmd('A4', 'DELETE Parent/Child')).status).toBe('OK')
    expect((await c.cmd('A5', 'DELETE Parent')).status).toBe('OK')
    c.close()
  })
})
