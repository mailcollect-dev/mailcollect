// App↔real-backend contract parity suite (docs/reports/integ-fix):
// the endpoints/semantics the Nuxt app client expects that the backend gained
// or fixed — folders/counts, auth preferences GET, live/events ring,
// inbox membership at ingest, multi-word search, textBody/htmlBody decoding.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addRule, body, call, expectEnvelope, issueToken, makeApi, makeUser, seedMessage, until, type TestApi } from './helpers.js'

let api: TestApi
let adminToken: string

beforeAll(async () => {
  api = await makeApi()
  adminToken = await issueToken(api, api.adminId, 'admin')
})
afterAll(async () => {
  await api.close()
})

describe('GET /folders/counts (parity item 3)', () => {
  beforeAll(async () => {
    await seedMessage(api, { id: 'pc-1', from: 'a@x.test', subject: 'counts one', body: 'alpha' })
    await seedMessage(api, { id: 'pc-2', from: 'b@x.test', subject: 'counts two', body: 'beta' })
    await seedMessage(api, { id: 'pc-3', from: 'c@x.test', subject: 'counts three', body: 'gamma' })
    await call(api.app, 'PATCH', '/api/v1/messages/pc-2/state', { token: adminToken, body: { read: true } })
  })

  it('returns unread + total counts keyed by folder id', async () => {
    const res = await call(api.app, 'GET', '/api/v1/folders/counts', { token: adminToken })
    expect(res.statusCode).toBe(200)
    const json = body(res)
    expect(json.counts).toBeTypeOf('object')
    expect(json.totals).toBeTypeOf('object')
    const inbox = (await api.storage.folders.findFolder(api.adminId, 'Inbox'))!
    expect(json.totals[inbox.id]).toBeGreaterThanOrEqual(3)
    // pc-2 was marked read, so at least two of the three pc-* seeds stay unread
    expect(json.counts[inbox.id]).toBeGreaterThanOrEqual(2)
    expect(json.counts[inbox.id]).toBeLessThanOrEqual(json.totals[inbox.id])
  })

  it('is visibility-scoped: a denied message never inflates counts', async () => {
    await seedMessage(api, { id: 'pc-secret', from: 'secret@deny.test', subject: 'secret counts', body: 'hidden' })
    const anonInbox = (await api.storage.folders.findFolder('anonymous', 'Inbox'))!
    // anonymous viewer: the seeded allow-all rule covers it, so totals start > 0
    const countsBefore = body(await call(api.app, 'GET', '/api/v1/folders/counts'))
    expect(countsBefore.totals[anonInbox.id] ?? 0).toBeGreaterThan(0)
    await addRule(api, {
      kind: 'deny',
      targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'deny.test' }] },
    })
    const countsAfter = body(await call(api.app, 'GET', '/api/v1/folders/counts'))
    expect(countsAfter.totals[anonInbox.id] ?? 0).toBe((countsBefore.totals[anonInbox.id] ?? 0) - 1)
    // admin is unaffected by a deny rule aimed at anonymous
    const adminCounts = body(await call(api.app, 'GET', '/api/v1/folders/counts', { token: adminToken }))
    const adminInbox = (await api.storage.folders.findFolder(api.adminId, 'Inbox'))!
    expect(adminCounts.totals[adminInbox.id]).toBeGreaterThan(0)
  })
})

describe('GET/PATCH /auth/me/preferences (parity item 4)', () => {
  let userId: string
  let token: string

  beforeAll(async () => {
    const u = await makeUser(api, 'prefs@parity.test')
    userId = u.id
    token = await issueToken(api, u.id)
  })

  it('GET returns {preferences: null} until something is stored', async () => {
    const res = await call(api.app, 'GET', '/api/v1/auth/me/preferences', { token })
    expect(res.statusCode).toBe(200)
    expect(body(res)).toEqual({ preferences: null })
  })

  it('PATCH merges and GET reflects the stored record', async () => {
    const p1 = body(await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', { token, body: { theme: 'dark' } }))
    expect(p1.preferences).toMatchObject({ theme: 'dark' })
    const p2 = body(await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', { token, body: { threadingEnabled: false } }))
    expect(p2.preferences).toMatchObject({ theme: 'dark', threadingEnabled: false })
    const got = body(await call(api.app, 'GET', '/api/v1/auth/me/preferences', { token }))
    expect(got.preferences).toMatchObject({ theme: 'dark', threadingEnabled: false })
    // /auth/me carries the same record
    const me = body(await call(api.app, 'GET', '/api/v1/auth/me', { token }))
    expect(me.preferences).toMatchObject({ theme: 'dark', threadingEnabled: false })
  })

  it('requires a signed-in identity (anonymous 401)', async () => {
    expectEnvelope(await call(api.app, 'GET', '/api/v1/auth/me/preferences'), 401, 'AUTH_REQUIRED')
  })

  it('preferences are per-user', async () => {
    const other = await issueToken(api, api.adminId, 'admin')
    const got = body(await call(api.app, 'GET', '/api/v1/auth/me/preferences', { token: other }))
    expect(got.preferences).not.toMatchObject({ theme: 'dark' })
  })
})

describe('GET /live/events (parity item 5)', () => {
  it('streams message_ingested to visible viewers and tracks nextSeq', async () => {
    const meta = await seedMessage(api, { id: 'live-1', from: 'live@parity.test', subject: 'live wire one', body: 'ev' })
    // ingest paths (SMTP/POP3/API) notify the bus after storage.insert — mirror that seam
    api.bundle.bus.emit('message_ingested', { meta })
    const res = await until(
      () => call(api.app, 'GET', '/api/v1/live/events?since=0', { token: adminToken }),
      (r) => (body(r).events ?? []).some((e: any) => e.event?.message?.id === 'live-1'),
    )
    const json = body(res)
    expect(json.events.some((e: any) => e.event.type === 'message_ingested' && e.event.message.id === 'live-1')).toBe(true)
    expect(json.nextSeq).toBeGreaterThan(0)
    // seq cursors page forward: asking past nextSeq yields nothing
    const empty = body(await call(api.app, 'GET', `/api/v1/live/events?since=${json.nextSeq}`, { token: adminToken }))
    expect(empty.events).toEqual([])
    expect(empty.nextSeq).toBe(json.nextSeq)
  })

  it('state_changed only surfaces to the acting user', async () => {
    await call(api.app, 'PATCH', '/api/v1/messages/live-1/state', { token: adminToken, body: { starred: true } })
    const adminEvents = body(await call(api.app, 'GET', '/api/v1/live/events?since=0', { token: adminToken }))
    expect(adminEvents.events.some((e: any) => e.event.type === 'state_changed' && e.event.messageId === 'live-1')).toBe(true)
    const outsider = await makeUser(api, 'outsider@parity.test')
    const outsiderToken = await issueToken(api, outsider.id)
    const outsiderEvents = body(await call(api.app, 'GET', '/api/v1/live/events?since=0', { token: outsiderToken }))
    expect(outsiderEvents.events.some((e: any) => e.event.type === 'state_changed')).toBe(false)
  })

  it('message_ingested is filtered by query-time visibility', async () => {
    await addRule(api, {
      kind: 'deny',
      targets: [{ kind: 'user', userId: 'outsider-placeholder' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'invisible@parity.test' }] },
    })
    const meta = await seedMessage(api, { id: 'live-hidden', from: 'invisible@parity.test', subject: 'hidden live', body: 'shh' })
    api.bundle.bus.emit('message_ingested', { meta })
    const adminEvents = body(await call(api.app, 'GET', '/api/v1/live/events?since=0', { token: adminToken }))
    expect(adminEvents.events.some((e: any) => e.event.message?.id === 'live-hidden')).toBe(true)
    // a plain user without an allow rule sees nothing (admin-only default)
    const plain = await makeUser(api, 'plain@parity.test')
    const plainToken = await issueToken(api, plain.id)
    const plainEvents = body(await call(api.app, 'GET', '/api/v1/live/events?since=0', { token: plainToken }))
    expect(plainEvents.events.some((e: any) => e.event.type === 'message_ingested')).toBe(false)
  })

  it('shape matches the client contract { events: [{seq, event}], nextSeq }', async () => {
    const json = body(await call(api.app, 'GET', '/api/v1/live/events?since=0', { token: adminToken }))
    const e = json.events[0]
    expect(typeof e.seq).toBe('number')
    expect(typeof e.event.type).toBe('string')
  })
})

describe('inbox membership at ingest + archive round-trip (parity item 6)', () => {
  beforeAll(async () => {
    await seedMessage(api, { id: 'ib-1', from: 'ib@parity.test', subject: 'inbox ingest one', body: 'x' })
  })

  it('SMTP-path inserts appear under folder=inbox without any PATCH', async () => {
    const res = body(await call(api.app, 'GET', '/api/v1/messages?folder=inbox&limit=200', { token: adminToken }))
    expect(res.items.map((i: any) => i.id)).toContain('ib-1')
  })

  it('archive removes from the inbox view, undo restores it', async () => {
    const folders = body(await call(api.app, 'GET', '/api/v1/folders', { token: adminToken })).items
    const inboxId = folders.find((f: any) => f.name === 'Inbox').id
    const archiveId = folders.find((f: any) => f.name === 'Archive').id
    await call(api.app, 'PATCH', '/api/v1/messages/ib-1/state', { token: adminToken, body: { folderIds: [inboxId, archiveId] } })
    let res = body(await call(api.app, 'GET', '/api/v1/messages?folder=inbox&limit=200', { token: adminToken }))
    expect(res.items.map((i: any) => i.id)).not.toContain('ib-1')
    res = body(await call(api.app, 'GET', '/api/v1/messages?folder=archive&limit=200', { token: adminToken }))
    expect(res.items.map((i: any) => i.id)).toContain('ib-1')
    // undo (app restoreFolders): back to inbox only
    await call(api.app, 'PATCH', '/api/v1/messages/ib-1/state', { token: adminToken, body: { folderIds: [inboxId] } })
    res = body(await call(api.app, 'GET', '/api/v1/messages?folder=inbox&limit=200', { token: adminToken }))
    expect(res.items.map((i: any) => i.id)).toContain('ib-1')
  })

  it('star flag syncs the Starred system folder membership', async () => {
    await call(api.app, 'PATCH', '/api/v1/messages/ib-1/state', { token: adminToken, body: { starred: true } })
    const res = body(await call(api.app, 'GET', '/api/v1/messages?folder=starred&limit=200', { token: adminToken }))
    expect(res.items.map((i: any) => i.id)).toContain('ib-1')
    const st = body(await call(api.app, 'PATCH', '/api/v1/messages/ib-1/state', { token: adminToken, body: { starred: false } })).state
    expect(st.folderIds.some((fid: string) => fid.includes('fld'))).toBe(true) // still inbox/... folders
    const starred = body(await call(api.app, 'GET', '/api/v1/messages?folder=starred&limit=200', { token: adminToken }))
    expect(starred.items.map((i: any) => i.id)).not.toContain('ib-1')
  })

  it('a user created after seeding is backfilled into their Inbox', async () => {
    const late = await api.storage.users.createUser({ email: 'late@parity.test', password: 'late-pass-123', name: 'Late', role: 'admin' })
    await api.storage.folders.ensureSystemFolders(late.id)
    const lateToken = await issueToken(api, late.id, 'admin')
    const res = body(await call(api.app, 'GET', '/api/v1/messages?folder=inbox&limit=200', { token: lateToken }))
    expect(res.items.map((i: any) => i.id)).toContain('ib-1')
    expect(res.items.map((i: any) => i.id)).toContain('pc-1')
  })
})

describe('multi-word search (parity item 7)', () => {
  beforeAll(async () => {
    await seedMessage(api, { id: 'sw-1', from: 'sw@parity.test', subject: 'Quarterly report 2 (draft)', body: 'numbers inside' })
    await seedMessage(api, { id: 'sw-2', from: 'sw@parity.test', subject: 'report only', body: 'other words' })
    await seedMessage(api, { id: 'sw-3', from: 'noreply@stripe.com', subject: 'billing ping', body: 'see stripe.com for details' })
  })

  const idsFor = async (q: string): Promise<string[]> => {
    const res = await call(api.app, 'GET', `/api/v1/search?q=${encodeURIComponent(q)}&limit=50`, { token: adminToken })
    expect(res.statusCode).toBe(200)
    return body(res).items.map((i: any) => i.id)
  }

  it('ANDs bare words', async () => {
    const ids = await idsFor('report 2')
    expect(ids).toContain('sw-1')
    expect(ids).not.toContain('sw-2')
  })
  it('quoted phrases work', async () => {
    const ids = await idsFor('"report 2"')
    expect(ids).toContain('sw-1')
  })
  it('case-insensitive word order independent', async () => {
    const ids = await idsFor('REPORT quarterly')
    expect(ids).toContain('sw-1')
  })
  it('punctuation token alignment (stripe.com matches noreply@stripe.com)', async () => {
    const ids = await idsFor('stripe.com')
    expect(ids).toContain('sw-3')
  })
  it('special-character junk does not error or match everything', async () => {
    expect(await idsFor('report -2 (draft)')).toEqual(expect.arrayContaining(['sw-1']))
    expect(await idsFor('...')).toEqual([])
    expect(await idsFor('AND OR NOT')).toEqual([])
  })
  it('single-token prefix search still works (regression)', async () => {
    const ids = await idsFor('quarte')
    expect(ids).toContain('sw-1')
  })
})

describe('message detail textBody / htmlBody (parity item 8)', () => {
  const B = 'par-bnd-77'

  async function seedRaw(id: string, raw: string, attachments: { id: string; path: string; filename: string; mimeType: string; size: number }[] = []): Promise<void> {
    const rawPath = await api.storage.files.saveRaw(id, Buffer.from(raw, 'utf8'))
    await api.storage.messages.insert({
      id,
      rawPath,
      receivedAt: new Date().toISOString(),
      from: 'mime@parity.test',
      to: ['me@parity.test'],
      cc: [],
      bcc: [],
      subject: `mime ${id}`,
      messageId: `<${id}@parity.test>`,
      inReplyTo: null,
      references: [],
      size: raw.length,
      snippet: '',
      attachments,
      // ingest fallback text (search row) — must NOT win over the parsed parts
      bodyText: 'FALLBACK-SEARCH-TEXT',
      headers: { subject: `mime ${id}` },
    } as any)
  }

  it('multipart text+html+attachment: textBody = decoded text/plain, htmlBody = html', async () => {
    await seedRaw('mime-multi', [
      'From: mime@parity.test', 'Subject: mime multi', 'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${B}"`, '',
      `--${B}`, 'Content-Type: multipart/alternative; boundary="alt-77"', '',
      '--alt-77', 'Content-Type: text/plain; charset=utf-8', '', 'plain-part-body',
      '--alt-77', 'Content-Type: text/html; charset=utf-8', '', '<p>html-part-body</p>',
      '--alt-77--', '',
      `--${B}`, 'Content-Type: application/octet-stream; name="f.bin"', 'Content-Disposition: attachment; filename="f.bin"', '', 'aGVsbG8=',
      `--${B}--`, '',
    ].join('\r\n'), [{ id: 'att-fbin', path: `attachments/mime-multi/f.bin`, filename: 'f.bin', mimeType: 'application/octet-stream', size: 9 }])
    const d = body(await call(api.app, 'GET', '/api/v1/messages/mime-multi', { token: adminToken }))
    expect(d.textBody).toContain('plain-part-body')
    expect(d.textBody).not.toContain('FALLBACK')
    expect(d.htmlBody).toContain('html-part-body')
    expect(d.attachments).toHaveLength(1)
  })

  it('html-only: textBody is null (NOT the html, NOT a stripped derivative)', async () => {
    await seedRaw('mime-html', [
      'From: mime@parity.test', 'Subject: mime html only', 'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8', '', '<h1>heading</h1><p>body</p>', '',
    ].join('\r\n'))
    const d = body(await call(api.app, 'GET', '/api/v1/messages/mime-html', { token: adminToken }))
    expect(d.textBody).toBeNull()
    expect(d.htmlBody).toContain('<h1>heading</h1>')
  })

  it('text-only: textBody set, htmlBody null', async () => {
    await seedRaw('mime-text', [
      'From: mime@parity.test', 'Subject: mime text only',
      'Content-Type: text/plain; charset=utf-8', '', 'plain only', '',
    ].join('\r\n'))
    const d = body(await call(api.app, 'GET', '/api/v1/messages/mime-text', { token: adminToken }))
    expect(d.textBody).toContain('plain only')
    expect(d.htmlBody).toBeNull()
  })
})

describe('threads envelope sanity (parity items 1/9)', () => {
  it('GET /threads returns { items, total } with messageIds rows', async () => {
    const res = await call(api.app, 'GET', '/api/v1/threads?limit=50', { token: adminToken })
    expect(res.statusCode).toBe(200)
    const json = body(res)
    expect(Array.isArray(json.items)).toBe(true)
    expect(typeof json.total).toBe('number')
    const row = json.items.find((t: any) => t.messageIds?.includes('ib-1'))
    expect(row).toBeTruthy()
    expect(typeof row.count).toBe('number')
  })
})
