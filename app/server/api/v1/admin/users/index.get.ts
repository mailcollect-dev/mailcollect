import type { MockUserRef } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'
import { toUserRef } from '../../../../utils/mappers'

export default defineEventHandler((event): MockUserRef[] => {
  requireAdmin(event)
  return db().users.filter(u => u.id !== 'anonymous').map(toUserRef)
})
