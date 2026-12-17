import { z } from 'zod'
import type { AdminGroup } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'

const CreateGroup = z.object({
  name: z.string().min(1).max(100),
  memberIds: z.array(z.string()).default([]),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const body = await parseBody(event, CreateGroup)
  const d = db()
  if (d.groups.some(g => g.name.toLowerCase() === body.name.toLowerCase())) {
    fail('CONFLICT', 'A group with this name already exists')
  }
  for (const m of body.memberIds) {
    if (!d.users.some(u => u.id === m && u.id !== 'anonymous')) fail('VALIDATION', `Unknown member: ${m}`)
  }
  const group = { id: nextId('g'), name: body.name, memberIds: body.memberIds }
  d.groups.push(group)
  audit(admin.email, 'group.create', group.name)
  return group
})
