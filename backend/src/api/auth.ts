// AuthN/ACL layer: short-TTL JWT (10 min, @fastify/jwt) + DB refresh token,
// dual Bearer auth (`Authorization: Bearer mc_*` personal API tokens), cookie
// session for the web client, and the anonymous shared identity fallback
// (PROJECT_NOTES: Access Model). Every /api/v1 route runs `authenticate` as a
// preHandler: unauthenticated requests resolve to the anonymous identity;
// `requireUser`/`requireAdmin` gate the routes that need more.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { timingSafeEqual } from 'node:crypto'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import type { UserStore } from '../contracts.js'
import { ANONYMOUS_USER_ID } from '../storage/index.js'
import { ApiError } from './errors.js'

export const ACCESS_COOKIE = 'mc_at'
export const REFRESH_COOKIE = 'mc_rt'
export const ACCESS_TTL = '10m' // minutes — ARCHITECTURE §3

export interface ViewerContext {
  kind: 'anonymous' | 'user'
  userId: string
  role: 'admin' | 'user'
  /** How this request authenticated — drives the CSRF guard. */
  via: 'none' | 'api_token' | 'bearer_jwt' | 'cookie_jwt' | 'query_jwt'
}

declare module 'fastify' {
  interface FastifyRequest {
    viewer: ViewerContext
  }
}

interface JwtPayload {
  sub: string
  role: 'admin' | 'user'
  anon?: boolean
}

export function viewerOf(req: FastifyRequest): ViewerContext {
  return req.viewer
}

/** Read the raw bearer/cookie/query credentials without validating them. */
function extractCredentials(req: FastifyRequest): {
  bearer?: string
  cookieToken?: string
  queryToken?: string
} {
  const header = req.headers.authorization
  const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies
  const cookieToken = cookies?.[ACCESS_COOKIE]
  const q = req.query as Record<string, unknown> | undefined
  const queryToken =
    req.url.includes('access_token=') && q && typeof q.access_token === 'string'
      ? q.access_token
      : undefined
  return { bearer, cookieToken, queryToken }
}

/** Constant-time string compare for shared secrets (metrics bearer, …). */
export function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

export function registerAuth(
  app: FastifyInstance,
  users: UserStore,
  jwtSecret: string,
  options: { bearerPassthrough?: string } = {},
): void {
  void app.register(cookie)
  void app.register(jwt, { secret: jwtSecret })

  app.addHook('preHandler', async (req: FastifyRequest, _reply: FastifyReply) => {
    req.viewer = await resolveViewer(app, users, req, options)
    // CSRF guard (PROJECT_NOTES Security Baseline): cookie-authenticated
    // state-changing requests must not come from a foreign origin. Bearer
    // routes are exempt; a missing Origin (curl/harness inject) is same-origin.
    const method = req.method.toUpperCase()
    if (req.viewer.via === 'cookie_jwt' && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const origin = req.headers.origin
      if (origin) {
        let originHost: string | null = null
        try {
          originHost = normalizeHost(new URL(origin).host)
        } catch {
          originHost = null
        }
        // normalizeHost strips default ports so `http://localhost:80` and the
        // WHATWG URL host form `localhost` (or a server on :80) compare equal.
        if (originHost !== null && originHost !== normalizeHost(String(req.headers.host ?? ''))) {
          throw new ApiError(403, 'FORBIDDEN', 'cross-origin cookie request refused (CSRF)')
        }
      }
    }
  })
}

/** Host with default port stripped: 'localhost:80' -> 'localhost', 'h:8443' stays. */
function normalizeHost(host: string): string {
  try {
    return new URL(`http://${host}`).host
  } catch {
    return host
  }
}

async function resolveViewer(
  app: FastifyInstance,
  users: UserStore,
  req: FastifyRequest,
  options: { bearerPassthrough?: string } = {},
): Promise<ViewerContext> {
  const { bearer, cookieToken, queryToken } = extractCredentials(req)

  if (bearer && bearer.startsWith('mc_')) {
    const verified = await users.verifyApiToken(bearer)
    if (!verified) throw new ApiError(401, 'AUTH_INVALID', 'unknown, revoked or expired API token')
    return { kind: 'user', userId: verified.userId, role: verified.role, via: 'api_token' }
  }

  if (bearer && options.bearerPassthrough && constantTimeEquals(bearer, options.bearerPassthrough)) {
    // METRICS_TOKEN (routes/system.ts) is a route-scoped scraping credential:
    // the auth layer must neither reject it nor treat it as an identity, so it
    // resolves to anonymous and the metrics preHandler does the real gate.
    return { kind: 'anonymous', userId: ANONYMOUS_USER_ID, role: 'user', via: 'none' }
  }

  const candidates: Array<{ token: string; via: ViewerContext['via'] }> = []
  if (bearer) candidates.push({ token: bearer, via: 'bearer_jwt' })
  if (queryToken) candidates.push({ token: queryToken, via: 'query_jwt' })
  if (cookieToken) candidates.push({ token: cookieToken, via: 'cookie_jwt' })

  for (const candidate of candidates) {
    let payload: JwtPayload
    try {
      payload = (await app.jwt.verify(candidate.token)) as unknown as JwtPayload
    } catch {
      continue // try the next credential; a stale cookie must not kill a valid Bearer
    }
    if (typeof payload?.sub !== 'string') continue
    if (payload.anon === true) {
      return { kind: 'anonymous', userId: ANONYMOUS_USER_ID, role: 'user', via: candidate.via }
    }
    const role: 'admin' | 'user' = payload.role === 'admin' ? 'admin' : 'user'
    return { kind: 'user', userId: payload.sub, role, via: candidate.via }
  }

  if (bearer || cookieToken || queryToken) {
    // Credentials were presented but nothing verified: distinguish expired from
    // invalid via the jwt decode (no signature check) error name.
    throw new ApiError(401, 'AUTH_INVALID', 'invalid or expired access token')
  }

  // No credentials at all -> the shared anonymous identity (zero-config mode).
  return { kind: 'anonymous', userId: ANONYMOUS_USER_ID, role: 'user', via: 'none' }
}

/** 401 unless the caller authenticated as a real account (anonymous rejected). */
export async function requireUser(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  if (req.viewer.kind !== 'user') {
    throw new ApiError(401, 'AUTH_REQUIRED', 'authentication required')
  }
}

/** 401 for anonymous, 403 for non-admin accounts. */
export async function requireAdmin(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  if (req.viewer.kind !== 'user') {
    throw new ApiError(401, 'AUTH_REQUIRED', 'authentication required')
  }
  if (req.viewer.role !== 'admin') {
    throw new ApiError(403, 'FORBIDDEN', 'administrator role required')
  }
}

export function signAccessToken(
  app: FastifyInstance,
  payload: JwtPayload,
): string {
  return app.jwt.sign(payload, { expiresIn: ACCESS_TTL })
}
