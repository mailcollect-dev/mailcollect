// Message routes: list contract + filters, detail/raw/attachment payloads,
// per-user state, soft delete, release (admin-only), threads grouping, and
// the visibility matrix (anonymous / plain user / admin, deny-wins).
import { describe, it, expect, afterEach } from 'vitest'
import { ListResult, MessageDetail } from '@mailcollect/shared'
import {
  makeApi, makeUser, issueToken, call, body, expectEnvelope, seedMessage, addRule, until, type TestApi,
} from './helpers.js'
import type { Releaser } from '../releaser.js'
import type { StoredMessageMeta } from '../../contracts.js'

describe('message routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  async function seeded() {
    const a = await makeApi()
    await seedMessage(a, { id: 'm1', from: 'alice@x.test', subject: 'Quarterly report', body: 'numbers inside needleword', receivedAt: '2026-01-01T03:00:00Z' })
    await seedMessage(a, {
      id: 'm2', from: 'ci@x.test', subject: 'Build failed', body: 'the pipeline exploded',
      receivedAt: '2026-01-01T02:00:00Z',
      attachments: [{ filename: 'log.txt', mimeType: 'text/plain', data: Buffer.from('line1\nline2\n') }],
    })
    await seedMessage(a, {
      id: 'm3', from: 'bob@x.test', subject: 'Re: Build failed', body: 'fixed now',
      receivedAt: '2026-01-01T01:00:00Z',
      inReplyTo: '<m2@seed.test>', references: ['<m2@seed.test>'],
    })
    return a
  }

  it('GET /messages -> ListResult, newest first, contract-pure summaries', async () => {
    api = await seeded()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'GET', '/api/v1/messages', { token: adminTok })
    const list = ListResult.parse(res.json())
    expect(list.total).toBe(3)
    expect(list.items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3'])
    expect(list.nextCursor).toBeNull()
  })

  it('anonymous sees everything while the seed allow-all rule is on', async () => {
    api = await seeded()
    const res = await call(api.app, 'GET', '/api/v1/messages')
    expect(res.statusCode).toBe(200)
    expect(body(res).total).toBe(3)
  })

  it('plain user with no matching rule sees nothing; denied detail is 404 (existence never leaks)', async () => {
    api = await seeded()
    const bob = await makeUser(api, 'bob@api.test')
    const tok = await issueToken(api, bob.id)
    const list = await call(api.app, 'GET', '/api/v1/messages', { token: tok })
    expect(body(list).total).toBe(0)
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/m1', { token: tok }), 404, 'NOT_FOUND')
  })

  it('allow rule targeting a user opens exactly the matching messages; deny wins', async () => {
    api = await seeded()
    const bob = await makeUser(api, 'bob@api.test')
    await addRule(api, {
      kind: 'allow', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'failed' }] },
    })
    const tok = await issueToken(api, bob.id)
    let list = await call(api.app, 'GET', '/api/v1/messages', { token: tok })
    expect(new Set(body(list).items.map((i: { id: string }) => i.id))).toEqual(new Set(['m2', 'm3']))
    await addRule(api, {
      kind: 'deny', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'ci@' }] },
    })
    list = await call(api.app, 'GET', '/api/v1/messages', { token: tok })
    expect(body(list).items.map((i: { id: string }) => i.id)).toEqual(['m3'])
  })

  it('list query validation: limit bounds and junk values -> 422 VALIDATION', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    for (const bad of ['limit=0', 'limit=5000', 'limit=abc', 'read=maybe', 'before=not-a-date']) {
      expectEnvelope(await call(api.app, 'GET', `/api/v1/messages?${bad}`, { token: tok }), 422, 'VALIDATION')
    }
  })

  it('list filters: from / subject / read / starred / query / before / after', async () => {
    api = await seeded()
    const a = api
    const tok = await issueToken(a, a.adminId, 'admin')
    const ids = async (qs: string) => {
      const r = await call(a.app, 'GET', `/api/v1/messages?${qs}`, { token: tok })
      expect(r.statusCode).toBe(200)
      return body(r).items.map((i: { id: string }) => i.id)
    }
    expect(await ids('from=ci@')).toEqual(['m2'])
    expect(await ids('subject=Build')).toEqual(['m2', 'm3'])
    expect(await ids('query=needleword')).toEqual(['m1'])
    expect(await ids('before=2026-01-01T02:30:00Z')).toEqual(['m2', 'm3'])
    expect(await ids('after=2026-01-01T02:30:00Z')).toEqual(['m1'])
    // read/starred need state rows first
    await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: { read: true, starred: true } })
    expect(await ids('read=read')).toEqual(['m1'])
    expect(await ids('read=unread')).toEqual(['m2', 'm3'])
    expect(await ids('starred=true')).toEqual(['m1'])
    expect(await ids('starred=false')).toEqual(['m2', 'm3'])
  })

  it('cursor paging: pages are disjoint, totals stable', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const p1 = body(await call(api.app, 'GET', '/api/v1/messages?limit=2', { token: tok }))
    expect(p1.items.length).toBe(2)
    expect(p1.nextCursor).toBeTruthy()
    const p2 = body(await call(api.app, 'GET', `/api/v1/messages?limit=2&cursor=${encodeURIComponent(p1.nextCursor)}`, { token: tok }))
    const overlap = p2.items.filter((s: { id: string }) => p1.items.some((o: { id: string }) => o.id === s.id))
    expect(overlap).toEqual([])
    expect(p2.total).toBe(3)
    expect(p2.nextCursor).toBeNull()
  })

  it('GET /messages/:id -> MessageDetail (headers, attachments, threading fields)', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'GET', '/api/v1/messages/m2', { token: tok })
    const d = MessageDetail.parse(res.json())
    expect(d.attachments.length).toBe(1)
    expect(d.attachments[0]?.filename).toBe('log.txt')
    expect(d.headers.some((h) => h.name.toLowerCase() === 'subject' && h.value === 'Build failed')).toBe(true)
    expect(d.textBody).toContain('pipeline')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/nope', { token: tok }), 404, 'NOT_FOUND')
  })

  it('GET /messages/:id/raw returns the MIME source', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'GET', '/api/v1/messages/m1/raw', { token: tok })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('message/rfc822')
    const src = res.body
    expect(src).toMatch(/Subject: Quarterly report/)
    expect(src).toMatch(/Message-ID: <m1@seed.test>/)
  })

  it('attachment download: exact bytes, mime type; unknown att -> 404', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const detail = body(await call(api.app, 'GET', '/api/v1/messages/m2', { token: tok }))
    const att = detail.attachments[0]
    const res = await call(api.app, 'GET', `/api/v1/messages/m2/attachments/${att.id}`, { token: tok })
    expect(res.statusCode).toBe(200)
    expect(res.rawPayload.toString()).toBe('line1\nline2\n')
    expect(String(res.headers['content-type'])).toContain('text/plain')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/m2/attachments/att_nope', { token: tok }), 404, 'NOT_FOUND')
  })

  it('PATCH state persists per-caller; malformed/empty patches -> 422', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: { read: true, starred: true } })
    expect(res.statusCode).toBe(200)
    expect(body(res).state).toMatchObject({ read: true, starred: true })
    const detail = body(await call(api.app, 'GET', '/api/v1/messages/m1', { token: tok }))
    expect(detail.read).toBe(true)
    expectEnvelope(await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: { read: 'yes-please' } }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: {} }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'PATCH', '/api/v1/messages/ghost/state', { token: tok, body: { read: true } }), 404, 'NOT_FOUND')
  })

  it('state is per-caller: admin read flags do not appear for anonymous', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: { read: true } })
    const anon = body(await call(api.app, 'GET', '/api/v1/messages/m1'))
    expect(anon.read).toBe(false)
  })

  it('DELETE soft-deletes for the caller only; re-GET 404 for the caller', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const del = await call(api.app, 'DELETE', '/api/v1/messages/m3', { token: tok })
    expect(del.statusCode).toBe(200)
    expect(body(del).ok).toBe(true)
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages/m3', { token: tok }), 404, 'NOT_FOUND')
    const anon = await call(api.app, 'GET', '/api/v1/messages/m3')
    expect(anon.statusCode).toBe(200)
    const list = body(await call(api.app, 'GET', '/api/v1/messages', { token: tok }))
    expect(list.items.some((i: { id: string }) => i.id === 'm3')).toBe(false)
  })

  it('threads group the reply chain under the root message', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'GET', '/api/v1/threads', { token: tok })
    expect(res.statusCode).toBe(200)
    const data = res.json() as { items: Array<{ id: string; messageIds: string[]; count: number }>; total: number }
    const chain = data.items.find((t) => t.messageIds.includes('m3'))
    expect(chain).toBeTruthy()
    expect(chain?.messageIds).toContain('m2')
    expect(chain?.id).toBe('m2')
    expect(data.total).toBe(2)
  })

  it('release: anonymous -> AUTH_REQUIRED, user -> FORBIDDEN, admin+default releaser -> 503 UPSTREAM_UNAVAILABLE + audit', async () => {
    api = await seeded()
    const userTok = await issueToken(api, (await makeUser(api, 'bob@api.test')).id)
    const adminTok = await issueToken(api, api.adminId, 'admin')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/messages/m1/release', { body: { mode: 'replay' } }), 401, 'AUTH_REQUIRED')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: userTok, body: { mode: 'replay' } }), 403, 'FORBIDDEN')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: adminTok, body: { mode: 'replay' } }), 503, 'UPSTREAM_UNAVAILABLE')
    const audit = body(await call(api.app, 'GET', '/api/v1/admin/audit-log', { token: adminTok }))
    expect(audit.items.some((e: { action: string }) => e.action === 'message.release.replay')).toBe(true)
  })

  it('release with an injected releaser: replay + forward succeed, mode validation 422', async () => {
    const calls: Array<{ kind: string; meta: StoredMessageMeta; to?: string[] }> = []
    const releaser: Releaser = {
      async forward(meta, to) { calls.push({ kind: 'forward', meta, to }) },
      async replay(meta) { calls.push({ kind: 'replay', meta }) },
    }
    api = await makeApi({ releaser })
    await seedMessage(api, { id: 'm1', from: 'a@x.test', subject: 'hi', body: 'b' })
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const r1 = await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: adminTok, body: { mode: 'replay' } })
    expect(r1.statusCode).toBe(200)
    expect(body(r1)).toMatchObject({ ok: true, mode: 'replay' })
    const r2 = await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: adminTok, body: { mode: 'forward', to: ['dest@x.test'] } })
    expect(r2.statusCode).toBe(200)
    expect(calls.map((c) => c.kind)).toEqual(['replay', 'forward'])
    expect(calls[1]?.to).toEqual(['dest@x.test'])
    expectEnvelope(await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: adminTok, body: { mode: 'teleport' } }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/messages/m1/release', { token: adminTok, body: { mode: 'forward' } }), 422, 'VALIDATION')
  })

  it('visibility recompute is live: a new deny rule hides the message at once', async () => {
    api = await seeded()
    const a = api
    const tok = await issueToken(a, a.adminId, 'admin')
    // admin is admin-only-default; use a targeted user to make deny/allow observable
    const bob = await makeUser(a, 'bob@api.test')
    await addRule(a, {
      kind: 'allow', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'report' }] },
    })
    const btok = await issueToken(a, bob.id)
    expect((await until(async () => body(await call(a.app, 'GET', '/api/v1/messages', { token: btok })), (l) => l.total === 1)).items[0].id).toBe('m1')
    await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: {
        kind: 'deny', targets: [{ kind: 'user', userId: bob.id }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'body' }, op: 'contains', value: 'numbers' }] },
      },
    })
    await until(async () => body(await call(a.app, 'GET', '/api/v1/messages', { token: btok })), (l) => l.total === 0)
    expectEnvelope(await call(a.app, 'GET', '/api/v1/messages/m1', { token: btok }), 404, 'NOT_FOUND')
  })

  it('folder-scoped list filters by folder id or name on the caller state', async () => {
    api = await seeded()
    const tok = await issueToken(api, api.adminId, 'admin')
    const folders = body(await call(api.app, 'GET', '/api/v1/folders', { token: tok })).items as Array<{ id: string; name: string }>
    const work = body(await call(api.app, 'POST', '/api/v1/folders', { token: tok, body: { name: 'Work' } }))
    await call(api.app, 'PATCH', '/api/v1/messages/m1/state', { token: tok, body: { folderIds: [work.id] } })
    const r = await call(api.app, 'GET', '/api/v1/messages?folder=work', { token: tok })
    expect(body(r).items.map((i: { id: string }) => i.id)).toEqual(['m1'])
    expect(folders.length).toBeGreaterThan(0)
  })

  it('search route: FTS across body, visibility-scoped per identity', async () => {
    api = await seeded()
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const hit = await call(api.app, 'GET', '/api/v1/search?q=needleword', { token: adminTok })
    expect(hit.statusCode).toBe(200)
    // the search response must satisfy the full ListResult contract (harness pins it)
    const data = ListResult.parse(hit.json())
    expect(data.items.map((i) => i.id)).toEqual(['m1'])
    expect(data.total).toBe(1)
    expect(data.nextCursor).toBeNull()
    for (const s of data.items) {
      const d = body(await call(api.app, 'GET', `/api/v1/messages/${s.id}`, { token: adminTok }))
      expect(d.id).toBe(s.id)
    }
    const bob = await makeUser(api, 'bob@api.test')
    const btok = await issueToken(api, bob.id)
    const scoped = await call(api.app, 'GET', '/api/v1/search?q=needleword', { token: btok })
    expect(body(scoped).total).toBe(0)
    expectEnvelope(await call(api.app, 'GET', '/api/v1/search', { token: adminTok }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/search?q=', { token: adminTok }), 422, 'VALIDATION')
  })
})
