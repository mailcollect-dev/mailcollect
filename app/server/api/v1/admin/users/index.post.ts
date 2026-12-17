import { UserCreateRequest } from '@mailcollect/shared'
import type { MockUserRef } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, ensureSystemFolders, nextId } from '../../../../utils/store'
import { toUserRef } from '../../../../utils/mappers'

// nits N3: shared STRICT contract now includes optional `role` (default 'user'),
// so the mock and the real backend accept exactly the same keys and an unknown
// key 422s on both.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const body = await parseBody(event, UserCreateRequest)
  const d = db()
  if (d.users.some(u => u.email.toLowerCase() === body.email.toLowerCase())) {
    fail('CONFLICT', 'A user with this email already exists')
  }
  const user = {
    id: nextId('u'), email: body.email, name: body.name ?? null, role: body.role ?? 'user',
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
