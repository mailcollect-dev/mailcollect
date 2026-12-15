// Folders + per-user filters: CRUD contracts, system-folder protection,
// retroactive filter runs, ingest-time filter application via the bus, stop flag.
import { describe, it, expect, afterEach } from 'vitest'
import { Folder, MessageFilter } from '@mailcollect/shared'
import {
  makeApi, makeUser, issueToken, call, body, expectEnvelope, seedMessage, addRule, until, type TestApi,
} from './helpers.js'

describe('folder routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('GET /folders self-heals system folders and carries counts', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId)
    const res = await call(api.app, 'GET', '/api/v1/folders', { token: tok })
    expect(res.statusCode).toBe(200)
    const items = body(res).items as Array<{ id: string; name: string; system: boolean; count: number }>
    for (const name of ['Inbox', 'Starred', 'Archive']) {
      expect(items.some((f) => f.name === name && f.system)).toBe(true)
    }
    for (const f of items) expect(Folder.safeParse({ id: f.id, name: f.name, system: f.system }).success).toBe(true)
    expect(items.every((f) => typeof f.count === 'number')).toBe(true)
  })

  it('create/rename/delete round-trip; name validation; unknown id 404', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId)
    const created = await call(api.app, 'POST', '/api/v1/folders', { token: tok, body: { name: 'Harness' } })
    expect(created.statusCode).toBe(201)
    const folder = created.json() as { id: string }
    const renamed = await call(api.app, 'PATCH', `/api/v1/folders/${folder.id}`, { token: tok, body: { name: 'Harness Renamed' } })
    expect(renamed.statusCode).toBe(200)
    expect(body(renamed).name).toBe('Harness Renamed')
    const del = await call(api.app, 'DELETE', `/api/v1/folders/${folder.id}`, { token: tok })
    expect(del.statusCode).toBe(200)
    const after = body(await call(api.app, 'GET', '/api/v1/folders', { token: tok }))
    expect(after.items.some((f: { id: string }) => f.id === folder.id)).toBe(false)
    expectEnvelope(await call(api.app, 'POST', '/api/v1/folders', { token: tok, body: { name: '' } }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/folders', { token: tok, body: { name: 'x'.repeat(101) } }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'PATCH', '/api/v1/folders/ghost', { token: tok, body: { name: 'ok' } }), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'DELETE', '/api/v1/folders/ghost', { token: tok }), 404, 'NOT_FOUND')
  })

  it('system folders are protected: rename/delete -> 403 FORBIDDEN', async () => {
    api = await makeApi()
    const tok = await issueToken(api, api.adminId)
    const inbox = body(await call(api.app, 'GET', '/api/v1/folders', { token: tok }))
      .items.find((f: { name: string }) => f.name === 'Inbox') as { id: string }
    expectEnvelope(await call(api.app, 'PATCH', `/api/v1/folders/${inbox.id}`, { token: tok, body: { name: 'Landed' } }), 403, 'FORBIDDEN')
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/folders/${inbox.id}`, { token: tok }), 403, 'FORBIDDEN')
  })

  it('folders are per-user: another account never sees them', async () => {
    api = await makeApi()
    const adminTok = await issueToken(api, api.adminId)
    const created = body(await call(api.app, 'POST', '/api/v1/folders', { token: adminTok, body: { name: 'Private' } }))
    const bob = await makeUser(api, 'bob@api.test')
    const btok = await issueToken(api, bob.id)
    const bobs = body(await call(api.app, 'GET', '/api/v1/folders', { token: btok }))
    expect(bobs.items.some((f: { id: string }) => f.id === created.id)).toBe(false)
    expectEnvelope(await call(api.app, 'PATCH', `/api/v1/folders/${created.id}`, { token: btok, body: { name: 'stolen' } }), 404, 'NOT_FOUND')
  })
})

describe('filter routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('CRUD: 201 create, list, patch stop, delete; foreign ids 404; invalid bodies 422', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    const btok = await issueToken(api, bob.id)
    const created = await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: {
        order: 1, stop: false,
        match: { logic: 'ANY', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Harness' }] },
        actions: [{ type: 'star' }],
      },
    })
    expect(created.statusCode).toBe(201)
    expect(MessageFilter.safeParse(created.json()).success).toBe(true)
    const id = (created.json() as { id: string }).id
    const list = await call(api.app, 'GET', '/api/v1/filters', { token: btok })
    expect(body(list).items.some((f: { id: string }) => f.id === id)).toBe(true)
    const patched = await call(api.app, 'PATCH', `/api/v1/filters/${id}`, { token: btok, body: { stop: true } })
    expect(body(patched).stop).toBe(true)
    const del = await call(api.app, 'DELETE', `/api/v1/filters/${id}`, { token: btok })
    expect(del.statusCode).toBe(200)
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/filters/${id}`, { token: btok }), 404, 'NOT_FOUND')
    // another user cannot touch bob's filter
    const carol = await makeUser(api, 'carol@api.test')
    const ctok = await issueToken(api, carol.id)
    const bobFilter = body(await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] }, actions: [{ type: 'markRead' }] },
    }))
    expectEnvelope(await call(api.app, 'DELETE', `/api/v1/filters/${bobFilter.id}`, { token: ctok }), 404, 'NOT_FOUND')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] }, actions: [] },
    }), 422, 'VALIDATION')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'nope' }, op: 'contains', value: 'x' }] }, actions: [{ type: 'star' }] },
    }), 422, 'VALIDATION')
  })

  it('POST /filters/run applies matching filters retroactively (star + markRead)', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    await addRule(api, {
      kind: 'allow', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: '@x.test' }] },
    })
    await seedMessage(api, { id: 'f1', from: 'a@x.test', subject: 'Report A', body: 'one' })
    await seedMessage(api, { id: 'f2', from: 'b@x.test', subject: 'Other', body: 'two' })
    const btok = await issueToken(api, bob.id)
    await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: {
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Report' }] },
        actions: [{ type: 'star' }, { type: 'markRead' }],
      },
    })
    const run = await call(api.app, 'POST', '/api/v1/filters/run', { token: btok })
    expect(run.statusCode).toBe(200)
    const stats = run.json() as { messagesProcessed: number; messagesChanged: number; filtersApplied: number }
    expect(stats.messagesProcessed).toBe(2)
    expect(stats.messagesChanged).toBe(1)
    expect(stats.filtersApplied).toBe(1)
    const starred = body(await call(api.app, 'GET', '/api/v1/messages?starred=true', { token: btok }))
    expect(starred.items.map((i: { id: string }) => i.id)).toEqual(['f1'])
    const unread = body(await call(api.app, 'GET', '/api/v1/messages?read=unread', { token: btok }))
    expect(unread.items.map((i: { id: string }) => i.id)).toEqual(['f2'])
    // no filters -> zero run
    const carol = await makeUser(api, 'carol@api.test')
    const ctok = await issueToken(api, carol.id)
    const empty = await call(api.app, 'POST', '/api/v1/filters/run', { token: ctok })
    expect(body(empty)).toEqual({ messagesProcessed: 0, messagesChanged: 0, filtersApplied: 0 })
  })

  it('stop flag halts the chain at the first matching filter', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    await addRule(api, {
      kind: 'allow', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: '@x.test' }] },
    })
    await seedMessage(api, { id: 's1', from: 'a@x.test', subject: 'Stopper', body: 'x' })
    const btok = await issueToken(api, bob.id)
    await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Stopper' }] }, actions: [{ type: 'star' }], stop: true },
    })
    await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'Stopper' }] }, actions: [{ type: 'delete' }] },
    })
    const run = await call(api.app, 'POST', '/api/v1/filters/run', { token: btok })
    expect(body(run).filtersApplied).toBe(1)
    const list = body(await call(api.app, 'GET', '/api/v1/messages', { token: btok }))
    expect(list.items.some((i: { id: string; starred: boolean }) => i.id === 's1' && i.starred)).toBe(true)
  })

  it('ingest-time application: bus message_ingested triggers user filters immediately', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    await addRule(api, {
      kind: 'allow', targets: [{ kind: 'user', userId: bob.id }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'live' }] },
    })
    const btok = await issueToken(api, bob.id)
    await call(api.app, 'POST', '/api/v1/filters', {
      token: btok,
      body: { match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'live' }] }, actions: [{ type: 'markRead' }] },
    })
    const meta = await seedMessage(api, { id: 'live1', from: 'smtp@x.test', subject: 'live arrival', body: 'pushed', receivedAt: new Date().toISOString() })
    api.bundle.bus.emit('message_ingested', { meta })
    const state = await until(
      () => api!.storage.messages.state(bob.id, 'live1'),
      (s) => s !== null && s.read === true,
    )
    expect(state?.read).toBe(true)
  })
})
