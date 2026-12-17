import { GroupCreateRequest } from '@mailcollect/shared'
import type { AdminGroup } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  // nits N3: shared STRICT contract (unknown keys 422, backend parity)
  const body = await parseBody(event, GroupCreateRequest)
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
