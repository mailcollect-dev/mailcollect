// Auth stubs: mc_session cookie (opaque token -> user id) and Bearer tokens.
// The real backend uses short-TTL JWT + DB refresh tokens (ARCHITECTURE §3);
// this mock keeps the same surface: cookie session + `Authorization: Bearer mc_*`.
import type { H3Event } from 'h3'
import type { UserRecord } from './seed'
import { db } from './store'
import { fail } from './http'

export const SESSION_COOKIE = 'mc_session'

export function currentUser(event: H3Event): UserRecord {
  const d = db()
  const token = getHeader(event, 'authorization')
  if (token?.startsWith('Bearer ')) {
    const match = d.tokens.find(t => t.token === token.slice(7).trim())
    if (match) {
      const user = d.users.find(u => u.id === match.userId)
      if (user && user.enabled) return user
      fail('AUTH_INVALID', 'API token user is disabled')
    }
    fail('AUTH_INVALID', 'Unknown API token')
  }
  const sessionId = getCookie(event, SESSION_COOKIE)
  if (sessionId) {
    // Primary: live session map (revocable). Fallback: self-describing dev token
    // `sess.<userId>.<rand>` so a hot-reloaded store (which drops the map) keeps
    // valid cookies working — dev-mock-only convenience, the real backend uses JWTs.
    let userId = d.sessions[sessionId]
    if (!userId && !d.revoked.includes(sessionId)) {
      const parsed = /^sess\.([^.]+)\./.exec(sessionId)
      if (parsed?.[1]) userId = parsed[1]
    }
    const user = userId ? d.users.find(u => u.id === userId) : undefined
    if (user && user.enabled) return user
    if (user && !user.enabled) fail('AUTH_REQUIRED', 'Account disabled')
    // stale session id -> anonymous
  }
  const anon = d.users.find(u => u.id === 'anonymous')
  if (!anon) fail('INTERNAL', 'Seed is missing the anonymous identity')
  return anon
}

export function isAnonymous(user: UserRecord): boolean {
  return user.id === 'anonymous'
}

export function requireAdmin(event: H3Event): UserRecord {
  const user = currentUser(event)
  if (user.role !== 'admin') fail('FORBIDDEN', 'Administrator role required')
  return user
}

export function requireAuthed(event: H3Event): UserRecord {
  const user = currentUser(event)
  if (isAnonymous(user)) fail('AUTH_REQUIRED', 'A signed-in user is required')
  return user
}

export function createSession(userId: string): string {
  const d = db()
  d.seq += 1
  const token = `sess.${userId}.${d.seq.toString(36)}${Math.random().toString(36).slice(2, 8)}`
  d.sessions[token] = userId
  return token
}

export function destroySession(event: H3Event): void {
  const token = getCookie(event, SESSION_COOKIE)
  if (token) {
    delete db().sessions[token]
    db().revoked.push(token)
  }
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
}

export function audit(actorEmail: string, action: string, target: string): void {
  const d = db()
  d.audit.unshift({
    id: `aud_${d.audit.length + 1}_${d.seq}`,
    at: new Date().toISOString(),
    actorEmail,
    action,
    target,
  })
}
