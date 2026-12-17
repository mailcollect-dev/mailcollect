import { z } from 'zod'
import type { MockUserRef } from '#shared/types'
import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'
import { toUserRef } from '../../../../../utils/mappers'

const PatchUser = z.object({
  name: z.string().min(1).max(120).nullable().optional(),
  role: z.enum(['admin', 'user']).optional(),
  enabled: z.boolean().optional(),
  password: z.string().min(8).max(500).optional(),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const user = d.users.find(u => u.id === id && u.id !== 'anonymous')
  if (!user) fail('NOT_FOUND', 'User not found')
  const body = await parseBody(event, PatchUser)
  const admins = d.users.filter(u => u.role === 'admin' && u.enabled)
  const losingAdmin = user.role === 'admin' && (body.role === 'user' || body.enabled === false)
  if (losingAdmin && admins.length <= 1) fail('CONFLICT', 'Instance must keep at least one enabled admin')
  if (user.id === admin.id && (body.role === 'user' || body.enabled === false)) {
    fail('CONFLICT', 'You cannot demote or disable your own account')
  }
  if (body.name !== undefined) user.name = body.name
  if (body.role !== undefined) user.role = body.role
  if (body.enabled !== undefined) user.enabled = body.enabled
  if (body.password !== undefined) user.password = body.password
  if (body.enabled === false || body.role) {
    // revocation story: dropped sessions when disabled/role-changed
    for (const [token, uid] of Object.entries(d.sessions)) {
      if (uid === user.id) delete d.sessions[token]
    }
  }
  audit(admin.email, 'user.update', `${user.email} (${Object.keys(body).join(',')})`)
  return toUserRef(user)
})
