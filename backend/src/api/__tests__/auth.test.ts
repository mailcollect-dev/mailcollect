// Auth & ACL contract suite: session login/refresh/logout, cookie session +
// rotation, the anonymous shared identity, mc_ API tokens, the CSRF guard and
// the setup-wizard bootstrap path.
import { describe, it, expect, afterEach } from 'vitest'
import { LoginRequest, SessionResponse, type VisibilityRule } from '@mailcollect/shared'
import {
  ADMIN_EMAIL, ADMIN_PASSWORD, makeApi, makeUser, issueToken, call, body, expectEnvelope, type TestApi,
} from './helpers.js'

describe('auth routes', () => {
  let api: TestApi | null = null
  afterEach(async () => {
    if (api) await api.close()
    api = null
  })

  it('login happy path -> SessionResponse + session cookies', async () => {
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    })
    expect(res.statusCode).toBe(200)
    const parsed = SessionResponse.safeParse(res.json())
    expect(parsed.success).toBe(true)
    const setCookies = res.headers['set-cookie'] as unknown as string[]
    const flat = (Array.isArray(setCookies) ? setCookies : [setCookies]).join('\n')
    expect(flat).toContain('mc_at=')
    expect(flat).toContain('mc_rt=')
  })

  it('login wrong password / unknown email -> 401 AUTH_INVALID', async () => {
    api = await makeApi()
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/login', { body: { email: ADMIN_EMAIL, password: 'nope' } }), 401, 'AUTH_INVALID')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/login', { body: { email: 'ghost@api.test', password: ADMIN_PASSWORD } }), 401, 'AUTH_INVALID')
  })

  it('login malformed body -> 422 VALIDATION envelope', async () => {
    api = await makeApi()
    const res = await call(api.app, 'POST', '/api/v1/auth/login', { body: { email: 'not-an-email' } })
    expectEnvelope(res, 422, 'VALIDATION')
    expect(body(res).error.details.issues.length).toBeGreaterThan(0)
    // the shared schema itself accepts the well-formed request (sanity)
    expect(LoginRequest.safeParse({ email: ADMIN_EMAIL, password: 'x' }).success).toBe(true)
  })

  it('refresh rotates the chain: new token works, old dies with AUTH_TOKEN_EXPIRED', async () => {
    api = await makeApi()
    const session = await api.storage.users.createRefreshSession(api.adminId)
    const refreshToken = `${session.tokenId}.${session.secret}`
    const r1 = await call(api.app, 'POST', '/api/v1/auth/refresh', { body: { refreshToken } })
    expect(r1.statusCode).toBe(200)
    const data = body(r1) as { accessToken: string; user: { role: string } }
    expect(data.user.role).toBe('admin')
    // old refresh is dead (rotation revokes the chain)
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/refresh', { body: { refreshToken } }), 401, 'AUTH_TOKEN_EXPIRED')
    // new access token authenticates
    const me = await call(api.app, 'GET', '/api/v1/auth/me', { token: data.accessToken })
    expect(me.statusCode).toBe(200)
    // the rotated refresh works once as well
    const rot = String(r1.headers['set-cookie'] as unknown as string[])
    const m = rot.match(/mc_rt=([^;]+)/)
    expect(m?.[1]).toBeTruthy()
    const r2 = await call(api.app, 'POST', '/api/v1/auth/refresh', { headers: { cookie: `mc_rt=${m?.[1]}` } })
    expect(r2.statusCode).toBe(200)
  })

  it('refresh garbage -> AUTH_INVALID, unknown session -> AUTH_TOKEN_EXPIRED, none -> AUTH_REQUIRED', async () => {
    api = await makeApi()
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/refresh', { body: { refreshToken: 'no-dot-here' } }), 401, 'AUTH_INVALID')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/refresh', { body: { refreshToken: 'tok.unknown' } }), 401, 'AUTH_TOKEN_EXPIRED')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/refresh', {}), 401, 'AUTH_REQUIRED')
  })

  it('logout revokes the refresh chain', async () => {
    api = await makeApi()
    const session = await api.storage.users.createRefreshSession(api.adminId)
    const refreshToken = `${session.tokenId}.${session.secret}`
    const out = await call(api.app, 'POST', '/api/v1/auth/logout', { body: { refreshToken } })
    expect(out.statusCode).toBe(200)
    expect(body(out).ok).toBe(true)
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/refresh', { body: { refreshToken } }), 401, 'AUTH_TOKEN_EXPIRED')
  })

  it('GET /auth/me anonymous fallback (zero-config identity)', async () => {
    api = await makeApi()
    const res = await call(api.app, 'GET', '/api/v1/auth/me')
    expect(res.statusCode).toBe(200)
    expect(body(res).anonymous).toBe(true)
    expect(body(res).id).toBe('anonymous')
    expect(body(res).email).toContain('anonymous')
  })

  it('GET /auth/me as admin carries firstLoginWarning while the seed rule is open', async () => {
    api = await makeApi()
    const token = await issueToken(api, api.adminId, 'admin')
    const res = await call(api.app, 'GET', '/api/v1/auth/me', { token })
    expect(res.statusCode).toBe(200)
    expect(body(res).role).toBe('admin')
    expect(body(res).anonymous).toBe(false)
    expect(body(res).firstLoginWarning).toBe(true)
  })

  it('unknown mc_ token and expired JWT both -> 401 AUTH_INVALID envelope', async () => {
    api = await makeApi()
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages', { token: 'mc_definitely_not_a_token' }), 401, 'AUTH_INVALID')
    const expired = api.app.jwt.sign({ sub: api.adminId, role: 'admin', exp: Math.floor(Date.now() / 1000) - 30 })
    // seam note: UserStore.verifyApiToken collapses unknown/revoked/expired into one
    // null, so the api layer cannot distinguish AUTH_TOKEN_EXPIRED for mc_ tokens;
    // an expired JWT bearer also resolves to AUTH_INVALID here.
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages', { token: expired }), 401, 'AUTH_INVALID')
  })

  it('CSRF guard: cross-origin cookie mutation refused, same-origin and bearer pass', async () => {
    api = await makeApi()
    const jwt = api.app.jwt.sign({ sub: api.adminId, role: 'admin' }, { expiresIn: '10m' })
    const cross = await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', {
      body: { theme: 'dark' },
      headers: { cookie: `mc_at=${jwt}`, origin: 'http://evil.example' },
    })
    expectEnvelope(cross, 403, 'FORBIDDEN')
    const same = await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', {
      body: { theme: 'dark' },
      headers: { cookie: `mc_at=${jwt}`, origin: 'http://localhost:80' },
    })
    expect(same.statusCode).toBe(200)
    expect(body(same).preferences.theme).toBe('dark')
    const bearer = await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', {
      body: { lang: 'eo' },
      token: jwt,
      headers: { origin: 'http://evil.example' },
    })
    expect(bearer.statusCode).toBe(200)
  })

  it('preferences merge across patches', async () => {
    api = await makeApi()
    const token = await issueToken(api, api.adminId)
    await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', { token, body: { a: 1 } })
    const res = await call(api.app, 'PATCH', '/api/v1/auth/me/preferences', { token, body: { b: 2 } })
    expect(body(res).preferences).toEqual({ a: 1, b: 2 })
  })

  it('setup-status + create-admin bootstrap, then wizard closes forever', async () => {
    api = await makeApi({ noAdmin: true })
    const s1 = await call(api.app, 'GET', '/api/v1/auth/setup-status')
    expect(s1.statusCode).toBe(200)
    expect(body(s1).needsSetup).toBe(true)
    expect(body(s1).seedAnonymousAllowEnabled).toBe(true)
    const created = await call(api.app, 'POST', '/api/v1/auth/create-admin', {
      body: { email: 'root@api.test', password: 'root-pass-123', name: 'Root' },
    })
    expect(created.statusCode).toBe(201)
    expect(body(created).role).toBe('admin')
    const again = await call(api.app, 'POST', '/api/v1/auth/create-admin', {
      body: { email: 'root2@api.test', password: 'root-pass-123' },
    })
    expectEnvelope(again, 409, 'CONFLICT')
    const s2 = await call(api.app, 'GET', '/api/v1/auth/setup-status')
    expect(body(s2).needsSetup).toBe(false)
    const login = await call(api.app, 'POST', '/api/v1/auth/login', {
      body: { email: 'root@api.test', password: 'root-pass-123' },
    })
    expect(login.statusCode).toBe(200)
  })

  it('create-admin validation: short password -> 422', async () => {
    api = await makeApi({ noAdmin: true })
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/create-admin', { body: { email: 'x@api.test', password: 'short' } }), 422, 'VALIDATION')
  })

  it('disabled account cannot log in', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    await api.storage.users.updateUser(bob.id, { enabled: false })
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/login', { body: { email: 'bob@api.test', password: 'user-pass-123' } }), 403, 'FORBIDDEN')
  })

  it('personal API tokens: guard, create (label persists), list, revoke kills the token', async () => {
    api = await makeApi()
    expectEnvelope(await call(api.app, 'GET', '/api/v1/auth/tokens'), 401, 'AUTH_REQUIRED')
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const created = await call(api.app, 'POST', '/api/v1/auth/tokens', { token: adminTok, body: { label: 'ci-runner' } })
    expect(created.statusCode).toBe(201)
    const t = body(created)
    expect(typeof t.token).toBe('string')
    expect(t.token.startsWith('mc_')).toBe(true)
    // shared contract field is `label` (NOT `name`); it must persist
    expect(t.label).toBe('ci-runner')
    const list = await call(api.app, 'GET', '/api/v1/auth/tokens', { token: adminTok })
    expect(body(list).items.some((x: { label: string }) => x.label === 'ci-runner')).toBe(true)
    const del = await call(api.app, 'DELETE', `/api/v1/auth/tokens/${t.id}`, { token: adminTok })
    expect(del.statusCode).toBe(200)
    expectEnvelope(await call(api.app, 'GET', '/api/v1/messages', { token: t.token }), 401, 'AUTH_INVALID')
  })

  it('admin-scope tokens: normal users cannot mint them, admins can', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    const bobTok = await issueToken(api, bob.id, 'user')
    expectEnvelope(await call(api.app, 'POST', '/api/v1/auth/tokens', { token: bobTok, body: { scopes: 'admin' } }), 403, 'FORBIDDEN')
    const adminTok = await issueToken(api, api.adminId, 'admin')
    const minted = await call(api.app, 'POST', '/api/v1/auth/tokens', { token: adminTok, body: { scopes: 'admin', label: 'ops' } })
    expect(minted.statusCode).toBe(201)
    expect(body(minted).scope).toBe('admin')
    // the minted admin-scope token reaches admin surfaces
    const rules = await call(api.app, 'GET', '/api/v1/admin/rules', { token: body(minted).token })
    expect(rules.statusCode).toBe(200)
  })

  it('requireUser routes reject anonymous with AUTH_REQUIRED, non-admins reach admin gates as FORBIDDEN', async () => {
    api = await makeApi()
    const bob = await makeUser(api, 'bob@api.test')
    const bobTok = await issueToken(api, bob.id, 'user')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/admin/rules', { token: bobTok }), 403, 'FORBIDDEN')
    expectEnvelope(await call(api.app, 'GET', '/api/v1/admin/rules'), 401, 'AUTH_REQUIRED')
    const rules = await call(api.app, 'GET', '/api/v1/admin/rules', { token: bobTok })
    void rules
    const vis: VisibilityRule[] = (await api.storage.admin.listRules()) as VisibilityRule[]
    expect(vis.some((r) => r.id === 'seed-allow-all-anonymous')).toBe(true)
  })
})
