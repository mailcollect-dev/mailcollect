import { GroupUpdateRequest } from '@mailcollect/shared'
import type { AdminGroup } from '#shared/types'
import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const group = d.groups.find(g => g.id === id)
  if (!group) fail('NOT_FOUND', 'Group not found')
  // nits N3: shared STRICT contract (unknown keys 422, backend parity)
  const body = await parseBody(event, GroupUpdateRequest)
  if (body.memberIds) {
    for (const m of body.memberIds) {
      if (!d.users.some(u => u.id === m && u.id !== 'anonymous')) fail('VALIDATION', `Unknown member: ${m}`)
    }
  }
  if (body.name) group.name = body.name
  if (body.memberIds) group.memberIds = body.memberIds
  audit(admin.email, 'group.update', group.name)
  return group
})
