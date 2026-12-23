// Auth routes: session login/refresh/logout, /me, API tokens, and the
// create-admin bootstrap endpoint (setup wizard / first-admin path,
// PROJECT_NOTES: User Management). Cookie session = mc_at (JWT, TTL
// JWT_ACCESS_TTL default 10m) + mc_rt (DB-backed refresh, httpOnly, scoped to
// /api/v1/auth).
//
// Decision (integ-fix2 M2): refresh rotation is PER LOGIN CHAIN (family).
// Rotating replaces only the presented session and issues its successor in the
// same family; REPLAYING an already-rotated token revokes that whole chain
// (replay = the chain is compromised) while the user's other concurrent login
// chains keep working. Password rotation / account disable / explicit logout
// still revoke every session of the user (a kicked user is really gone).
//
// Decision (integ-fix2 M3): the login and create-admin limiters key on the
// client IP. Behind the single-hop app deployment (MC_TRUST_PROXY=1) the app
// appends the real client IP to X-Forwarded-For and the limiter uses its first
// entry; without MC_TRUST_PROXY the socket IP stays authoritative, so a direct
// client cannot split buckets by spoofing XFF. Only these two limiters consult
// XFF — everything else keeps socket semantics.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { LoginRequest, CreateAdminRequest, ApiTokenCreateRequest, z } from '@mailcollect/shared'
import { ANONYMOUS_EMAIL, SETTINGS_KEYS } from '../../storage/index.js'
import { verifyPassword } from '../../storage/user.store.js'
import { REFRESH_SESSION_TTL_MS } from '../../storage/constants.js'
import { ttlSeconds } from '../../core/config.js'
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

/**
 * Rate-limit bucket key (login / create-admin). With MC_TRUST_PROXY the app
 * server is the only reachable hop and appends the real client IP to
 * X-Forwarded-For; its FIRST entry is the client. Without it, socket IP only.
 */
function limiterKeyOf(ctx: ApiContext) {
  const trustProxy = ctx.env.MC_TRUST_PROXY === true
  return (req: FastifyRequest): string => {
    if (trustProxy) {
      const xff = req.headers['x-forwarded-for']
      const first = typeof xff === 'string' ? xff.split(',')[0]?.trim() : ''
      if (first) return first
    }
    return req.ip
  }
}

export function registerAuthRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx
  const accessTtl = ctx.env.JWT_ACCESS_TTL ?? '10m'
  // Cookie lifetime must COVER the token lifetime: an expired-but-present
  // mc_at is the SPA's 401 signal that triggers the silent refresh. Keep a
  // small grace past the token expiry even for short test TTLs.
  const accessCookieMaxAge = Math.max(600, ttlSeconds(accessTtl) + 120)
  const loginLimiter = { max: 20, timeWindow: '1 minute' as const, keyGenerator: limiterKeyOf(ctx) }
  const createAdminLimiter = { max: 10, timeWindow: '1 minute' as const, keyGenerator: limiterKeyOf(ctx) }

  // ---------------- login / refresh / logout ----------------

  app.post(
    '/auth/login',
    { config: { rateLimit: loginLimiter } },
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
      setSessionCookies(reply, sessionCookieSecure(req), accessToken, `${session.tokenId}.${session.secret}`, accessCookieMaxAge)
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
    // Per-chain rotation (integ-fix2 M2): only the presented session is
    // replaced; a replay of an already-consumed token kills that chain only.
    const outcome = await storage.users.rotateRefreshSession(parsed.tokenId, parsed.secret)
    switch (outcome.kind) {
      case 'ok': break
      case 'unknown':
      case 'revoked':
      case 'expired':
      case 'reused':
        throw new ApiError(401, 'AUTH_TOKEN_EXPIRED', 'refresh session revoked, expired or unknown')
      case 'bad_secret':
        throw new ApiError(401, 'AUTH_INVALID', 'refresh token mismatch')
      case 'disabled':
        throw new ApiError(403, 'FORBIDDEN', 'account disabled')
    }
    if (outcome.kind !== 'ok') throw new ApiError(401, 'AUTH_TOKEN_EXPIRED', 'refresh session revoked, expired or unknown')
    const user = await storage.users.getUserById(outcome.userId)
    if (!user || !user.enabled) throw new ApiError(403, 'FORBIDDEN', 'account disabled')
    const accessToken = signAccessToken(app, { sub: user.id, role: user.role })
    setSessionCookies(reply, sessionCookieSecure(req), accessToken, `${outcome.session.tokenId}.${outcome.session.secret}`, accessCookieMaxAge)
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
        // Explicit logout stays user-wide on purpose: "signed out everywhere"
        // is the safe reading; per-chain semantics apply to rotation only.
        await storage.users.revokeAllSessions(validated.userId)
        await storage.admin.logAudit({ actorUserId: validated.userId, action: 'auth.logout', targetType: 'user', targetId: validated.userId })
      }
    }
    clearSessionCookies(reply, sessionCookieSecure(req))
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
    { config: { rateLimit: createAdminLimiter } },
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

/**
 * True when the CLIENT-facing request was HTTPS: either the socket is TLS or a
 * reverse proxy set X-Forwarded-Proto (the app proxy forwards that header).
 */
function isHttpsRequest(req: FastifyRequest): boolean {
  const xfp = req.headers['x-forwarded-proto']
  const first = (Array.isArray(xfp) ? xfp[0] : xfp)?.split(',')[0]?.trim().toLowerCase()
  return first === 'https' || req.protocol === 'https'
}

/**
 * Session-cookie `Secure` attribute policy (deep-check #7). `MC_COOKIE_SECURE`
 * forces the flag: 1/true/yes/on = always, 0/false/no/off = never. Unset (auto)
 * follows the request scheme (X-Forwarded-Proto first, then the socket), so a
 * zero-config http://localhost run keeps working while any HTTPS deployment
 * (TLS terminator setting X-Forwarded-Proto, or direct TLS) gets Secure cookies.
 */
function sessionCookieSecure(req: FastifyRequest): boolean {
  const raw = (process.env.MC_COOKIE_SECURE ?? '').trim().toLowerCase()
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false
  return isHttpsRequest(req)
}

function setSessionCookies(
  reply: import('fastify').FastifyReply,
  secure: boolean,
  accessToken: string,
  refreshValue: string,
  accessCookieMaxAge: number,
): void {
  reply
    .setCookie(ACCESS_COOKIE, accessToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: accessCookieMaxAge,
    })
    .setCookie(REFRESH_COOKIE, refreshValue, {
      path: '/api/v1/auth',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: Math.floor(REFRESH_SESSION_TTL_MS / 1000),
    })
}

function clearSessionCookies(reply: import('fastify').FastifyReply, secure: boolean): void {
  reply.clearCookie(ACCESS_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure })
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth', httpOnly: true, sameSite: 'lax', secure })
}
