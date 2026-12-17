import type { MockUserRef } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'
import { toUserRef } from '../../../../utils/mappers'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  return { items: db().users.filter(u => u.id !== 'anonymous').map(toUserRef) }
})
