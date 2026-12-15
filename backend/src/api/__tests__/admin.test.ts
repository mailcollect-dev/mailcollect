// Admin surface (/api/v1/admin/*): guard matrix, users/groups/rules/webhooks
// CRUD, audit logging of every mutation, settings + first-login onboarding.
import { describe, it, expect, afterEach } from 'vitest'
import { VisibilityRule } from '@mailcollect/shared'
import {
  makeApi, makeUser, issueToken, call, body, expectEnvelope, type TestApi,
} from './helpers.js'

describe('admin routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  async function adminApi() {
    const a = await makeApi()
    const tok = await issueToken(a, a.adminId, 'admin')
    return { a, tok }
  }

  it('guard matrix: anonymous 401, user 403, admin 200 on every admin collection', async () => {
    api = await makeApi()
    const userTok = await issueToken(api, (await makeUser(api, 'bob@api.test')).id)
    for (const path of ['/users', '/groups', '/rules', '/webhooks', '/audit-log', '/settings']) {
      expectEnvelope(await call(api.app, 'GET', `/api/v1/admin${path}`), 401, 'AUTH_REQUIRED')
      expectEnvelope(await call(api.app, 'GET', `/api/v1/admin${path}`, { token: userTok }), 403, 'FORBIDDEN')
      const adminTok = await issueToken(api, api.adminId, 'admin')
      const res = await call(api.app, 'GET', `/api/v1/admin${path}`, { token: adminTok })
      expect(res.statusCode, path).toBe(200)
    }
  })

  it('rules CRUD via API: 201 create, list, patch persists, delete, rule_changed on bus', async () => {
    const { a, tok } = await adminApi()
    api = a
    let ruleChanged = 0
    a.bundle.bus.on('rule_changed', () => { ruleChanged += 1 })
    const created = await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: {
        kind: 'deny', targets: [{ kind: 'anonymous' }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'secret' }] },
      },
    })
    expect(created.statusCode).toBe(201)
    const parsed = VisibilityRule.safeParse(created.json())
    expect(parsed.success).toBe(true)
    const id = (created.json() as { id: string }).id
    expect(ruleChanged).toBeGreaterThan(0)
    const patched = await call(a.app, 'PATCH', `/api/v1/admin/rules/${id}`, { token: tok, body: { enabled: false } })
    expect(patched.statusCode).toBe(200)
    expect(body(patched).enabled).toBe(false)
    const list = await call(a.app, 'GET', '/api/v1/admin/rules', { token: tok })
    expect(body(list).items.some((r: { id: string; enabled: boolean }) => r.id === id && r.enabled === false)).toBe(true)
    const del = await call(a.app, 'DELETE', `/api/v1/admin/rules/${id}`, { token: tok })
    expect(del.statusCode).toBe(200)
    expectEnvelope(await call(a.app, 'GET', `/api/v1/admin/rules/${id}`, { token: tok }), 404, 'NOT_FOUND')
  })

  it('rule input validation: empty targets, unknown user/group targets -> 422', async () => {
    const { a, tok } = await adminApi()
    api = a
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: { kind: 'allow', targets: [], match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] } },
    }), 422, 'VALIDATION')
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: { kind: 'allow', targets: [{ kind: 'user', userId: 'ghost' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] } },
    }), 422, 'VALIDATION')
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: { kind: 'allow', targets: [{ kind: 'group', groupId: 'ghost-grp' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] } },
    }), 422, 'VALIDATION')
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/rules/nope', { token: tok, body: { enabled: false } }), 404, 'NOT_FOUND')
  })

  it('users CRUD: create 201 (no hash leak), duplicate 409, patch, disable semantics, self-target guards', async () => {
    const { a, tok } = await adminApi()
    api = a
    const created = await call(a.app, 'POST', '/api/v1/admin/users', {
      token: tok, body: { email: 'carol@api.test', password: 'carol-pass-123', name: 'Carol' },
    })
    expect(created.statusCode).toBe(201)
    const carol = created.json() as { id: string; email: string; role: string }
    expect(carol.role).toBe('user')
    expect(created.json()).not.toHaveProperty('passwordHash')
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/users', { token: tok, body: { email: 'carol@api.test', password: 'other-pass-123' } }), 409, 'CONFLICT')
    const patched = await call(a.app, 'PATCH', `/api/v1/admin/users/${carol.id}`, { token: tok, body: { name: 'Carol II', role: 'admin' } })
    expect(body(patched).name).toBe('Carol II')
    expect(body(patched).role).toBe('admin')
    // guards: self-disable / self-demote refused; anonymous identity untouchable
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/users/${a.adminId}`, { token: tok, body: { enabled: false } }), 409, 'CONFLICT')
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/users/${a.adminId}`, { token: tok, body: { role: 'user' } }), 409, 'CONFLICT')
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/users/anonymous', { token: tok, body: { enabled: false } }), 403, 'FORBIDDEN')
    expectEnvelope(await call(a.app, 'DELETE', '/api/v1/admin/users/anonymous', { token: tok }), 403, 'FORBIDDEN')
    expectEnvelope(await call(a.app, 'DELETE', `/api/v1/admin/users/${a.adminId}`, { token: tok }), 409, 'CONFLICT')
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/users/ghost', { token: tok, body: { name: 'x' } }), 404, 'NOT_FOUND')
    // DELETE = disable + revoke; disabled account cannot log in afterwards
    const del = await call(a.app, 'DELETE', `/api/v1/admin/users/${carol.id}`, { token: tok })
    expect(del.statusCode).toBe(200)
    expect(body(del).disabled).toBe(true)
    expectEnvelope(await call(a.app, 'POST', '/api/v1/auth/login', { body: { email: 'carol@api.test', password: 'carol-pass-123' } }), 403, 'FORBIDDEN')
  })

  it('password rotation: new password logs in, old one fails', async () => {
    const { a, tok } = await adminApi()
    api = a
    const created = await call(a.app, 'POST', '/api/v1/admin/users', { token: tok, body: { email: 'dave@api.test', password: 'dave-pass-1234' } })
    const id = (created.json() as { id: string }).id
    await call(a.app, 'PATCH', `/api/v1/admin/users/${id}`, { token: tok, body: { password: 'dave-new-pass-5' } })
    expectEnvelope(await call(a.app, 'POST', '/api/v1/auth/login', { body: { email: 'dave@api.test', password: 'dave-pass-1234' } }), 401, 'AUTH_INVALID')
    const login = await call(a.app, 'POST', '/api/v1/auth/login', { body: { email: 'dave@api.test', password: 'dave-new-pass-5' } })
    expect(login.statusCode).toBe(200)
  })

  it('groups CRUD: unknown members 422, create 201, member replace, delete 404 on second try', async () => {
    const { a, tok } = await adminApi()
    api = a
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'team', memberIds: ['ghost'] } }), 422, 'VALIDATION')
    const bob = await makeUser(a, 'bob@api.test')
    const created = await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'team', memberIds: [bob.id] } })
    expect(created.statusCode).toBe(201)
    const group = created.json() as { id: string; memberIds: string[] }
    expect(group.memberIds).toEqual([bob.id])
    const patched = await call(a.app, 'PATCH', `/api/v1/admin/groups/${group.id}`, { token: tok, body: { memberIds: [] } })
    expect(body(patched).memberIds).toEqual([])
    const del = await call(a.app, 'DELETE', `/api/v1/admin/groups/${group.id}`, { token: tok })
    expect(del.statusCode).toBe(200)
    expectEnvelope(await call(a.app, 'DELETE', `/api/v1/admin/groups/${group.id}`, { token: tok }), 404, 'NOT_FOUND')
  })

  it('group membership feeds visibility: rule targeting a group admits its members', async () => {
    const { a, tok } = await adminApi()
    api = a
    await (await import('./helpers.js')).seedMessage(a, { id: 'g1', from: 'g@x.test', subject: 'grouped message', body: 'g body' })
    const bob = await makeUser(a, 'bob@api.test')
    const group = await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'crew', memberIds: [bob.id] } })
    const rule = await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: {
        kind: 'allow', targets: [{ kind: 'group', groupId: (group.json() as { id: string }).id }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'grouped' }] },
      },
    })
    expect(rule.statusCode).toBe(201)
    const btok = await issueToken(a, bob.id)
    const list = await call(a.app, 'GET', '/api/v1/messages', { token: btok })
    expect(body(list).total).toBe(1)
  })

  it('webhooks CRUD: secret never echoed, hasSecret flag, deliveries endpoint, 404 paths', async () => {
    const { a, tok } = await adminApi()
    api = a
    const created = await call(a.app, 'POST', '/api/v1/admin/webhooks', {
      token: tok,
      body: { url: 'https://hooks.example.test/ingest', secret: 'sup3r-secret-key', boundTarget: { kind: 'anonymous' } },
    })
    expect(created.statusCode).toBe(201)
    const wh = created.json() as { id: string; hasSecret: boolean; secret?: unknown }
    expect(wh.hasSecret).toBe(true)
    expect(wh.secret).toBeUndefined()
    const list = await call(a.app, 'GET', '/api/v1/admin/webhooks', { token: tok })
    expect(body(list).items.find((w: { id: string }) => w.id === wh.id).hasSecret).toBe(true)
    const cleared = await call(a.app, 'PATCH', `/api/v1/admin/webhooks/${wh.id}`, { token: tok, body: { secret: null } })
    expect(body(cleared).hasSecret).toBe(false)
    const deliveries = await call(a.app, 'GET', `/api/v1/admin/webhooks/${wh.id}/deliveries`, { token: tok })
    expect(body(deliveries).items).toEqual([])
    expectEnvelope(await call(a.app, 'GET', '/api/v1/admin/webhooks/nope/deliveries', { token: tok }), 404, 'NOT_FOUND')
    const del = await call(a.app, 'DELETE', `/api/v1/admin/webhooks/${wh.id}`, { token: tok })
    expect(del.statusCode).toBe(200)
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/webhooks/${wh.id}`, { token: tok, body: { enabled: false } }), 404, 'NOT_FOUND')
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/webhooks', { token: tok, body: { url: 'ftp://nope.test', boundTarget: { kind: 'anonymous' } } }), 422, 'VALIDATION')
  })

  it('every admin mutation lands in the audit log with actor + action', async () => {
    const { a, tok } = await adminApi()
    api = a
    const user = await call(a.app, 'POST', '/api/v1/admin/users', { token: tok, body: { email: 'audit@api.test', password: 'audit-pass-123' } })
    const rule = await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: { kind: 'allow', targets: [{ kind: 'anonymous' }], match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'a' }] } },
    })
    const audit = await call(a.app, 'GET', '/api/v1/admin/audit-log?limit=100', { token: tok })
    const items = body(audit).items as Array<{ action: string; actorUserId: string; targetId?: string }>
    expect(items.some((e) => e.action === 'user.create' && e.actorUserId === a.adminId)).toBe(true)
    expect(items.some((e) => e.action === 'rule.create' && e.targetId === (rule.json() as { id: string }).id)).toBe(true)
    expectEnvelope(await call(a.app, 'GET', '/api/v1/admin/audit-log?limit=0', { token: tok }), 422, 'VALIDATION')
    void user
  })

  it('settings + onboarding: restrict anonymous flips seed rule, firstLoginWarning clears', async () => {
    const { a, tok } = await adminApi()
    api = a
    const s1 = await call(a.app, 'GET', '/api/v1/admin/settings', { token: tok })
    expect(body(s1)).toMatchObject({ anonymousVisibility: 'allow_all', onboardingDone: false, retention: null })
    // me: warning armed before any decision
    expect(body(await call(a.app, 'GET', '/api/v1/auth/me', { token: tok })).firstLoginWarning).toBe(true)
    const onb = await call(a.app, 'POST', '/api/v1/admin/onboarding/anonymous-visibility', { token: tok, body: { decision: 'restrict' } })
    expect(onb.statusCode).toBe(200)
    expect(body(onb).anonymousVisibility).toBe('restricted')
    expect(body(onb).onboardingDone).toBe(true)
    // anonymous inbox is now empty (seed rule off, no-rule = admin-only)
    const anonList = await call(a.app, 'GET', '/api/v1/messages')
    expect(body(anonList).total).toBe(0)
    // warning never comes back
    expect(body(await call(a.app, 'GET', '/api/v1/auth/me', { token: tok })).firstLoginWarning).toBe(false)
    // retention patch persists
    const ret = await call(a.app, 'PATCH', '/api/v1/admin/settings', { token: tok, body: { retention: { maxCount: 100 } } })
    expect(body(ret).retention).toMatchObject({ maxCount: 100 })
    // keep decision re-opens anonymous access
    const keep = await call(a.app, 'POST', '/api/v1/admin/onboarding/anonymous-visibility', { token: tok, body: { decision: 'keep' } })
    expect(body(keep).anonymousVisibility).toBe('allow_all')
    const anonList2 = await call(a.app, 'GET', '/api/v1/messages')
    expect(body(anonList2).total).toBe(0) // no messages stored in this instance
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/onboarding/anonymous-visibility', { token: tok, body: { decision: 'shrug' } }), 422, 'VALIDATION')
  })
})
