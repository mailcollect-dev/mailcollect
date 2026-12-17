import { z } from 'zod'
import { UserCreateRequest } from '@mailcollect/shared'
import type { MockUserRef } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, ensureSystemFolders, nextId } from '../../../../utils/store'
import { toUserRef } from '../../../../utils/mappers'

// Shared contract is the base (email, optional name, password >= 8); the mock
// additionally accepts role (defaults to 'user', promotion via PATCH per notes).
const CreateUser = UserCreateRequest.extend({
  role: z.enum(['admin', 'user']).default('user'),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const body = await parseBody(event, CreateUser)
  const d = db()
  if (d.users.some(u => u.email.toLowerCase() === body.email.toLowerCase())) {
    fail('CONFLICT', 'A user with this email already exists')
  }
  const user = {
    id: nextId('u'), email: body.email, name: body.name ?? null, role: body.role,
    enabled: true, createdAt: new Date().toISOString(), password: body.password,
  }
  d.users.push(user)
  d.prefs[user.id] = { ...DEFAULT_PREFS }
  d.states[user.id] = {}
  // parity with the real storage bootstrap: system folders exist at creation time
  ensureSystemFolders(d, user.id)
  audit(admin.email, 'user.create', `${user.email} (${user.role})`)
  return toUserRef(user)
})
