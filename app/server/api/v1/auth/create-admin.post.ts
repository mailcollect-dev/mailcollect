import { z } from 'zod'
import type { SessionResponse } from '@mailcollect/shared'
import { DEFAULT_PREFS } from '#shared/types'
import { db, ensureSystemFolders, nextId } from '../../../utils/store'
import { fail, parseBody } from '../../../utils/http'
import { audit, createSession, SESSION_COOKIE } from '../../../utils/auth'
import { sessionUser } from '../../../utils/mappers'

const CreateAdmin = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(500),
  name: z.string().min(1).max(120).optional(),
})

// One-time bootstrap (PROJECT_NOTES: first-admin via setup wizard).
// Canonical path (real-backend contract): POST /auth/create-admin.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const d = db()
  if (d.users.some(u => u.role === 'admin')) fail('CONFLICT', 'Setup already completed — an admin account exists')
  const body = await parseBody(event, CreateAdmin)
  if (d.users.some(u => u.email.toLowerCase() === body.email.toLowerCase())) {
    fail('CONFLICT', 'A user with this email already exists')
  }
  const user = {
    id: nextId('u'), email: body.email, name: body.name ?? null,
    role: 'admin' as const, enabled: true,
    createdAt: new Date().toISOString(), password: body.password,
  }
  d.users.push(user)
  d.prefs[user.id] = { ...DEFAULT_PREFS }
  d.states[user.id] = {}
  // parity with the real storage bootstrap: system folders exist at creation time
  ensureSystemFolders(d, user.id)
  const token = createSession(user.id)
  setCookie(event, SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 7 })
  audit(user.email, 'auth.setup-admin', 'first admin created via setup wizard')
  return { accessToken: token, user: sessionUser(user) }
})
