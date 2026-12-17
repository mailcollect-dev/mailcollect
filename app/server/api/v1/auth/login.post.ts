import { LoginRequest, type SessionResponse } from '@mailcollect/shared'
import { db } from '../../../utils/store'
import { fail, parseBody } from '../../../utils/http'
import { createSession, SESSION_COOKIE, audit } from '../../../utils/auth'
import { sessionUser } from '../../../utils/mappers'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const body = await parseBody(event, LoginRequest)
  const d = db()
  const user = d.users.find(u => u.email.toLowerCase() === body.email.toLowerCase() && u.id !== 'anonymous')
  if (!user || user.password !== body.password) fail('AUTH_INVALID', 'Invalid email or password')
  if (!user.enabled) fail('AUTH_REQUIRED', 'This account has been disabled')
  const token = createSession(user.id)
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 7,
  })
  if (user.role === 'admin') audit(user.email, 'auth.login', 'admin session')
  return { accessToken: token, user: sessionUser(user) }
})
