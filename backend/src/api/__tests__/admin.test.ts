// Admin surface (/api/v1/admin/*): guard matrix, users/groups/rules/webhooks
// CRUD, audit logging of every mutation, settings + first-login onboarding.
import { describe, it, expect, afterEach } from 'vitest'
import { VisibilityRule } from '@mailcollect/shared'
import { runRetentionNow } from '../../jobs/retention.js'
import {
  makeApi, makeUser, issueToken, call, body, expectEnvelope, seedMessage, type TestApi,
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

  // nits N3 (integ critic run-2): the admin create/edit request schemas are
  // z.strictObject (same posture as AdminSettingsPatch) — a key the contract
  // never had (e.g. `name` on a rule) must 422, not be silently dropped.
  it('strict admin contracts: unknown keys 422 on rule/user/group/webhook create+edit', async () => {
    const { a, tok } = await adminApi()
    api = a
    const ruleBody = {
      kind: 'allow', targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'x' }] },
    }
    // the critic's exact repro: a `name` key on rule create
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/rules', { token: tok, body: { ...ruleBody, name: 'my nice rule' } }), 422, 'VALIDATION')
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/rules/nope', { token: tok, body: { enabled: true } }), 404, 'NOT_FOUND') // valid body reaches handler -> 404
    const rule = await call(a.app, 'POST', '/api/v1/admin/rules', { token: tok, body: ruleBody })
    expect(rule.statusCode).toBe(201)
    const ruleId = (rule.json() as { id: string }).id
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/rules/${ruleId}`, { token: tok, body: { color: 'blue' } }), 422, 'VALIDATION')
    // users: unknown key 422; role is a real contract field now
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/users', {
      token: tok, body: { email: 'strict@api.test', password: 'strict-pass-123', isAdmin: true },
    }), 422, 'VALIDATION')
    const roleUser = await call(a.app, 'POST', '/api/v1/admin/users', {
      token: tok, body: { email: 'roled@api.test', password: 'roled-pass-123', role: 'admin' },
    })
    expect(roleUser.statusCode, JSON.stringify(roleUser.json())).toBe(201)
    expect((roleUser.json() as { role: string }).role).toBe('admin')
    const u = await makeUser(a, 'patchme@api.test')
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/users/${u.id}`, { token: tok, body: { name: 'ok', nick: 'nope' } }), 422, 'VALIDATION')
    // groups
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'strict-g', memberIds: [], icon: 'star' } }), 422, 'VALIDATION')
    const grp = await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'strict-g', memberIds: [] } })
    expect(grp.statusCode).toBe(201)
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/groups/${(grp.json() as { id: string }).id}`, { token: tok, body: { color: 'red' } }), 422, 'VALIDATION')
    // webhooks
    expectEnvelope(await call(a.app, 'POST', '/api/v1/admin/webhooks', {
      token: tok, body: { url: 'http://127.0.0.1:9/ho', boundTarget: { kind: 'anonymous' }, events: ['mail'] },
    }), 422, 'VALIDATION')
    const wh = await call(a.app, 'POST', '/api/v1/admin/webhooks', {
      token: tok, body: { url: 'http://127.0.0.1:9/ho', boundTarget: { kind: 'anonymous' } },
    })
    expect(wh.statusCode, JSON.stringify(wh.json())).toBe(201)
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/webhooks/${(wh.json() as { id: string }).id}`, { token: tok, body: { retryMs: 1000 } }), 422, 'VALIDATION')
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

  it('L1 group rename via PATCH: id stable, rule bindings survive, clash 409', async () => {
    const { a, tok } = await adminApi()
    api = a
    const bob = await makeUser(a, 'bob@api.test')
    const created = await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'ops', memberIds: [bob.id] } })
    expect(created.statusCode).toBe(201)
    const group = created.json() as { id: string; name: string; memberIds: string[] }

    // a visibility rule bound to the group id — rename must not orphan it
    const rule = await call(a.app, 'POST', '/api/v1/admin/rules', {
      token: tok,
      body: {
        kind: 'allow', targets: [{ kind: 'group', groupId: group.id }],
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'x' }] },
      },
    })
    expect(rule.statusCode).toBe(201)

    const renamed = await call(a.app, 'PATCH', `/api/v1/admin/groups/${group.id}`, { token: tok, body: { name: 'ops-team' } })
    expect(renamed.statusCode, JSON.stringify(renamed.json())).toBe(200)
    expect(body(renamed)).toMatchObject({ id: group.id, name: 'ops-team', memberIds: [bob.id] })

    const list = await call(a.app, 'GET', '/api/v1/admin/groups', { token: tok })
    const row = body(list).items.find((g: { id: string }) => g.id === group.id)
    expect(row?.name).toBe('ops-team')

    const rules = await call(a.app, 'GET', '/api/v1/admin/rules', { token: tok })
    expect(JSON.stringify(body(rules).items)).toContain(group.id)

    // rules targeting the group still admit its member after the rename
    await seedMessage(a, { id: 'rn1', from: 'r@x.test', subject: 'x ray', body: 'x' })
    const bobTok = await issueToken(a, bob.id)
    const seen = await call(a.app, 'GET', '/api/v1/messages', { token: bobTok })
    expect(body(seen).items.some((m: { id: string }) => m.id === 'rn1')).toBe(true)

    // rename + member replace in one patch
    const both = await call(a.app, 'PATCH', `/api/v1/admin/groups/${group.id}`, { token: tok, body: { name: 'ops-2', memberIds: [] } })
    expect(body(both)).toMatchObject({ name: 'ops-2', memberIds: [] })

    // case-insensitive name clash against another group -> 409 CONFLICT
    const other = await call(a.app, 'POST', '/api/v1/admin/groups', { token: tok, body: { name: 'alpha' } })
    expect(other.statusCode).toBe(201)
    const clash = await call(a.app, 'PATCH', `/api/v1/admin/groups/${group.id}`, { token: tok, body: { name: 'ALPHA' } })
    expectEnvelope(clash, 409, 'CONFLICT')

    // unknown group -> 404; guards unchanged (user token -> 403)
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/groups/no-such-group', { token: tok, body: { name: 'x' } }), 404, 'NOT_FOUND')
    const userTok = await issueToken(a, bob.id)
    expectEnvelope(await call(a.app, 'PATCH', `/api/v1/admin/groups/${group.id}`, { token: userTok, body: { name: 'x' } }), 403, 'FORBIDDEN')

    const audit = await call(a.app, 'GET', '/api/v1/admin/audit-log', { token: tok })
    const updateEntry = body(audit).items.find((e: { action: string; targetId: string | null }) => e.action === 'group.update' && e.targetId === group.id)
    expect(updateEntry?.detail).toMatchObject({ name: 'ops-2' })
  })

  it('L3 POST /admin/retention/run: 501 without a runner; purge + summary with the real jobs code', async () => {
    // (a) bare buildApp: the RetentionRunner seam is optional -> honest 501
    const bare = await makeApi()
    try {
      const bareTok = await issueToken(bare, bare.adminId, 'admin')
      expectEnvelope(await call(bare.app, 'POST', '/api/v1/admin/retention/run', { token: bareTok }), 501, 'INTERNAL')
      // guards run before the seam check
      expectEnvelope(await call(bare.app, 'POST', '/api/v1/admin/retention/run'), 401, 'AUTH_REQUIRED')
    } finally {
      await bare.close()
    }

    // (b) wired build: the runner delegates to the jobs module's real purge
    const wiredRef: { api?: TestApi } = {}
    api = await makeApi({ retentionRunner: { runNow: () => runRetentionNow(wiredRef.api!.storage) } })
    wiredRef.api = api
    const tok = await issueToken(api, api.adminId, 'admin')

    for (let i = 1; i <= 5; i++) {
      await seedMessage(api, {
        id: `ret${String(i)}`, from: 'purge@x.test', subject: `purge ${String(i)}`, body: 'p',
        receivedAt: `2026-01-0${String(i)}T00:00:00Z`,
      })
    }
    const set = await call(api.app, 'PATCH', '/api/v1/admin/settings', { token: tok, body: { retention: { maxCount: 2 } } })
    expect(set.statusCode).toBe(200)

    const run = await call(api.app, 'POST', '/api/v1/admin/retention/run', { token: tok })
    expect(run.statusCode, JSON.stringify(run.json())).toBe(200)
    expect(body(run)).toMatchObject({
      removed: 3, byAge: 0, byCount: 3, bySize: 0, filesRemoved: 3,
      policy: { maxCount: 2 }, // the caps snapshot the pass applied
    })

    // effect is real: only the newest two survive
    const msgs = await call(api.app, 'GET', '/api/v1/messages', { token: tok })
    const ids = body(msgs).items.map((m: { id: string }) => m.id)
    expect(ids.sort()).toEqual(['ret4', 'ret5'])
    expect(await api.storage.messages.getDetail('ret1')).toBeNull()

    // idempotent: a second pass under the same caps removes nothing
    const again = await call(api.app, 'POST', '/api/v1/admin/retention/run', { token: tok })
    expect(body(again).removed).toBe(0)
    expect(body(again).policy).toEqual({ maxCount: 2 })

    // every trigger is audit-logged
    const audit = await call(api.app, 'GET', '/api/v1/admin/audit-log', { token: tok })
    expect(JSON.stringify(body(audit).items)).toContain('retention.run')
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

  it('H1 settings PATCH is strict: flat/unknown keys 422, contract keys persist (no silent no-op)', async () => {
    const { a, tok } = await adminApi()
    api = a
    // the exact payload the old UI used to toast "saved" over — must now fail loudly
    const flat = await call(a.app, 'PATCH', '/api/v1/admin/settings', {
      token: tok,
      body: { retentionDays: 30, maxMessageCount: 100, maxStoreSizeMb: 50, anonymousEnabled: false, seededAllowAllActive: true, linkCheckEnabled: false },
    })
    expectEnvelope(flat, 422, 'VALIDATION')
    // and nothing changed
    const after = await call(a.app, 'GET', '/api/v1/admin/settings', { token: tok })
    expect(body(after)).toMatchObject({ anonymousVisibility: 'allow_all', retention: null })
    // contract shape persists exactly
    const ok = await call(a.app, 'PATCH', '/api/v1/admin/settings', {
      token: tok,
      body: { anonymousVisibility: 'restricted', retention: { ttlSeconds: 2592000, maxCount: 5000, maxSizeBytes: 104857600 } },
    })
    expect(ok.statusCode).toBe(200)
    expect(body(ok).retention).toEqual({ ttlSeconds: 2592000, maxCount: 5000, maxSizeBytes: 104857600 })
    expect(body(ok).anonymousVisibility).toBe('restricted')
    // nested unknown retention key is rejected too
    expectEnvelope(await call(a.app, 'PATCH', '/api/v1/admin/settings', {
      token: tok, body: { retention: { retentionDays: 3 } },
    }), 422, 'VALIDATION')
    const reread = await call(a.app, 'GET', '/api/v1/admin/settings', { token: tok })
    expect(body(reread).retention).toEqual({ ttlSeconds: 2592000, maxCount: 5000, maxSizeBytes: 104857600 })
  })

  it('H2 GET /admin/rules/unmatched: counts messages matching no enabled rule', async () => {
    const { a, tok } = await adminApi()
    api = a
    const { addRule, makeUser } = await import('./helpers.js')
    await seedMessage(a, { id: 'un1', from: 'a@x.test', subject: 'alpha', body: 'a' })
    await seedMessage(a, { id: 'un2', from: 'b@x.test', subject: 'beta matched', body: 'b' })
    // no non-admin users yet -> shown=false; the seed allow-all rule matches everything -> count=0
    const u0 = await call(a.app, 'GET', '/api/v1/admin/rules/unmatched', { token: tok })
    expect(u0.statusCode).toBe(200)
    expect(body(u0)).toEqual({ count: 0, shown: false })
    // restrict the seed, add an allow rule covering only un2 -> un1 unmatched
    await call(a.app, 'POST', '/api/v1/admin/onboarding/anonymous-visibility', { token: tok, body: { decision: 'restrict' } })
    await addRule(a, {
      kind: 'allow', targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'matched' }] },
    })
    await makeUser(a, 'erin@api.test')
    const u1 = await call(a.app, 'GET', '/api/v1/admin/rules/unmatched', { token: tok })
    expect(body(u1)).toEqual({ count: 1, shown: true })
    // guards
    expectEnvelope(await call(a.app, 'GET', '/api/v1/admin/rules/unmatched'), 401, 'AUTH_REQUIRED')
    const userTok = await issueToken(a, (await makeUser(a, 'erin2@api.test')).id)
    expectEnvelope(await call(a.app, 'GET', '/api/v1/admin/rules/unmatched', { token: userTok }), 403, 'FORBIDDEN')
  })
})
