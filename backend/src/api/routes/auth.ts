// Auth routes: session login/refresh/logout, /me, API tokens, and the
// create-admin bootstrap endpoint (setup wizard / first-admin path,
// PROJECT_NOTES: User Management). Cookie session = mc_at (10 min JWT) +
// mc_rt (DB-backed refresh, httpOnly, scoped to /api/v1/auth).
//
// Decision (noted in report): refresh rotation revokes the user's whole
// refresh chain then issues a new session (the UserStore seam only exposes
// revokeAllSessions). Single-chain-per-user matches the shared model's
// "Session { refreshChain }" and guarantees "a kicked user is really gone".
import type { FastifyInstance } from 'fastify'
import { LoginRequest, CreateAdminRequest, ApiTokenCreateRequest, z } from '@mailcollect/shared'
import { ANONYMOUS_EMAIL, SETTINGS_KEYS } from '../../storage/index.js'
import { verifyPassword } from '../../storage/user.store.js'
import { REFRESH_SESSION_TTL_MS } from '../../storage/constants.js'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { ACCESS_COOKIE, REFRESH_COOKIE, requireUser, signAccessToken, viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'

const prefsKey = (userId: string): string => `user.prefs.${userId}`

function parseRefreshCookie(value: string): { tokenId: string; secret: string } | null {
  const at = value.lastIndexOf('.')
  if (at <= 0 || at === value.length - 1) return null
  return { tokenId: value.slice(0, at), secret: value.slice(at + 1) }
}

export function registerAuthRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx

  // ---------------- login / refresh / logout ----------------

  app.post(
    '/auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parseInput(LoginRequest, req.body, 'login request')
      const user = await storage.users.getUserByEmail(body.email)
      if (!user || !(await verifyPassword(user.passwordHash, body.password))) {
        throw new ApiError(401, 'AUTH_INVALID', 'invalid email or password')
      }
      if (!user.enabled) {
        throw new ApiError(403, 'FORBIDDEN', 'account disabled')
      }
      const full = await storage.users.getUserById(user.id)
      if (!full) throw new ApiError(401, 'AUTH_INVALID', 'invalid email or password')

      const session = await storage.users.createRefreshSession(user.id)
      const accessToken = signAccessToken(app, { sub: user.id, role: user.role })
      setSessionCookies(reply, accessToken, `${session.tokenId}.${session.secret}`)
      await storage.admin.logAudit({ actorUserId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id })
      return {
        accessToken,
        user: { id: user.id, email: full.email, name: full.name, role: user.role },
      }
    },
  )

  app.post('/auth/refresh', async (req, reply) => {
    const cookies = (req as { cookies?: Record<string, string> }).cookies ?? {}
    const raw = cookies[REFRESH_COOKIE] ?? parseStringField(req.body, 'refreshToken')
    if (!raw) throw new ApiError(401, 'AUTH_REQUIRED', 'missing refresh token')
    const parsed = parseRefreshCookie(raw)
    if (!parsed) throw new ApiError(401, 'AUTH_INVALID', 'malformed refresh token')
    const validated = await storage.users.validateRefreshSession(parsed.tokenId, parsed.secret)
    if (!validated) {
      throw new ApiError(401, 'AUTH_TOKEN_EXPIRED', 'refresh session revoked, expired or unknown')
    }
    // Rotate: the old chain dies, one fresh session is issued.
    await storage.users.revokeAllSessions(validated.userId)
    const session = await storage.users.createRefreshSession(validated.userId)
    const user = await storage.users.getUserById(validated.userId)
    if (!user || !user.enabled) throw new ApiError(403, 'FORBIDDEN', 'account disabled')
    const accessToken = signAccessToken(app, { sub: user.id, role: user.role })
    setSessionCookies(reply, accessToken, `${session.tokenId}.${session.secret}`)
    return {
      accessToken,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    }
  })

  app.post('/auth/logout', async (req, reply) => {
    const cookies = (req as { cookies?: Record<string, string> }).cookies ?? {}
    const raw = cookies[REFRESH_COOKIE] ?? parseStringField(req.body, 'refreshToken')
    const parsed = raw ? parseRefreshCookie(raw) : null
    if (parsed) {
      const validated = await storage.users.validateRefreshSession(parsed.tokenId, parsed.secret)
      if (validated) {
        await storage.users.revokeAllSessions(validated.userId)
        await storage.admin.logAudit({ actorUserId: validated.userId, action: 'auth.logout', targetType: 'user', targetId: validated.userId })
      }
    }
    clearSessionCookies(reply)
    return { ok: true }
  })

  // ---------------- /me + preferences ----------------

  app.get('/auth/me', async (req) => {
    const viewer = viewerOf(req)
    if (viewer.kind === 'anonymous') {
      return {
        id: viewer.userId,
        email: ANONYMOUS_EMAIL,
        name: 'Anonymous',
        role: viewer.role,
        anonymous: true,
        preferences: await storage.admin.getSetting(prefsKey(viewer.userId), null),
      }
    }
    const user = await storage.users.getUserById(viewer.userId)
    if (!user) throw new ApiError(401, 'AUTH_INVALID', 'account no longer exists')
    if (!user.enabled) throw new ApiError(403, 'FORBIDDEN', 'account disabled')
    let firstLoginWarning: boolean | undefined
    if (user.role === 'admin') {
      const seedStillOpen = await storage.admin.hasSeedRuleEnabled()
      const onboardingDone = await storage.admin.getSetting<boolean>(SETTINGS_KEYS.adminOnboardingDone, false)
      firstLoginWarning = seedStillOpen && !onboardingDone
    }
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      anonymous: false,
      firstLoginWarning,
      preferences: await storage.admin.getSetting(prefsKey(user.id), null),
    }
  })

  // GET /auth/me/preferences — mirror of the PATCH below (parity item 4):
  // the app reads its prefs on every authed load; null = "nothing stored yet,
  // client defaults apply". Shape: { preferences } for symmetry with PATCH.
  app.get('/auth/me/preferences', { preHandler: [requireUser] }, async (req) => {
    const viewer = viewerOf(req)
    return {
      preferences: await storage.admin.getSetting<Record<string, unknown> | null>(prefsKey(viewer.userId), null),
    }
  })

  app.patch('/auth/me/preferences', { preHandler: [requireUser] }, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(z.record(z.string(), z.unknown()), req.body, 'preferences')
    const current = (await storage.admin.getSetting<Record<string, unknown>>(prefsKey(viewer.userId), {})) ?? {}
    const merged = { ...current, ...body }
    await storage.admin.setSetting(prefsKey(viewer.userId), merged)
    return { preferences: merged }
  })

  // ---------------- bootstrap: setup wizard / create-admin ----------------

  app.get('/auth/setup-status', async () => {
    return {
      needsSetup: !(await storage.users.hasAnyAdmin()),
      seedAnonymousAllowEnabled: await storage.admin.hasSeedRuleEnabled(),
    }
  })

  // Setup-wizard endpoint: open ONLY while no admin account exists; permanently
  // disabled once any admin exists (PROJECT_NOTES: three bootstrap methods).
  app.post(
    '/auth/create-admin',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parseInput(CreateAdminRequest, req.body, 'create-admin request')
      if (await storage.users.hasAnyAdmin()) {
        throw new ApiError(409, 'CONFLICT', 'an admin account already exists; the setup wizard is disabled')
      }
      try {
        const created = await storage.users.createUser({
          email: body.email,
          password: body.password,
          name: body.name ?? 'Administrator',
          role: 'admin',
        })
        await storage.folders.ensureSystemFolders(created.id)
        await storage.admin.logAudit({ actorUserId: created.id, action: 'admin.create_bootstrap', targetType: 'user', targetId: created.id })
        reply.code(201)
        return { id: created.id, email: created.email, name: created.name, role: created.role }
      } catch (err) {
        if (err instanceof Error && /user exists/.test(err.message)) {
          throw new ApiError(409, 'CONFLICT', 'an account with that email already exists')
        }
        throw err
      }
    },
  )

  // ---------------- personal API tokens (mc_*) ----------------

  app.post('/auth/tokens', { preHandler: [requireUser] }, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(ApiTokenCreateRequest, req.body ?? {}, 'token request')
    if (body.scopes === 'admin' && viewer.role !== 'admin') {
      throw new ApiError(403, 'FORBIDDEN', 'only admins can mint admin-scope tokens')
    }
    const { token, record } = await storage.users.createApiToken(viewer.userId, {
      label: body.label,
      scope: body.scopes,
      expiresAt: body.expiresAt ?? null,
    })
    reply.code(201)
    // The plaintext token is shown exactly once (hashed at rest).
    return { token, id: record.id, label: record.label, scope: record.scope, prefix: record.prefix, createdAt: record.createdAt, expiresAt: record.expiresAt }
  })

  app.get('/auth/tokens', { preHandler: [requireUser] }, async (req) => {
    const viewer = viewerOf(req)
    return { items: await storage.users.listApiTokens(viewer.userId) }
  })

  app.delete('/auth/tokens/:id', { preHandler: [requireUser] }, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(z.object({ id: z.string().min(1) }), req.params, 'token id')
    const owned = (await storage.users.listApiTokens(viewer.userId)).find((t) => t.id === id)
    if (!owned) throw new ApiError(404, 'NOT_FOUND', 'no such token for this account')
    await storage.users.revokeApiToken(id)
    return { ok: true }
  })
}

function parseStringField(body: unknown, field: string): string | undefined {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const v = (body as Record<string, unknown>)[field]
    if (typeof v === 'string') return v
  }
  return undefined
}

function setSessionCookies(reply: import('fastify').FastifyReply, accessToken: string, refreshValue: string): void {
  reply
    .setCookie(ACCESS_COOKIE, accessToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 600,
    })
    .setCookie(REFRESH_COOKIE, refreshValue, {
      path: '/api/v1/auth',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: Math.floor(REFRESH_SESSION_TTL_MS / 1000),
    })
}

function clearSessionCookies(reply: import('fastify').FastifyReply): void {
  reply.clearCookie(ACCESS_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax' })
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth', httpOnly: true, sameSite: 'lax' })
}
