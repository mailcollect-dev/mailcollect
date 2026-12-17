import type { SessionResponse } from '@mailcollect/shared'
import { createSession, destroySession, requireAuthed, SESSION_COOKIE } from '../../../utils/auth'
import { sessionUser } from '../../../utils/mappers'

// POST /auth/refresh (ARCHITECTURE §3): rotates the revocable DB-backed session.
// The old session token goes on the revocation list; a fresh one is issued.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  destroySession(event)
  const token = createSession(user.id)
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 7,
  })
  return { accessToken: token, user: sessionUser(user) }
})
