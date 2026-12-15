import { z } from 'zod'
import type { MockUserRef } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'
import { toUserRef } from '../../../../utils/mappers'

const CreateUser = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(500),
  name: z.string().min(1).max(120).optional(),
  role: z.enum(['admin', 'user']),
})

export default defineEventHandler(async (event): Promise<MockUserRef> => {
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
  audit(admin.email, 'user.create', `${user.email} (${user.role})`)
  return toUserRef(user)
})
