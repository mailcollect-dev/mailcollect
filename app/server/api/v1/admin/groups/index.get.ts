import type { AdminGroup } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler((event): AdminGroup[] => {
  requireAdmin(event)
  return db().groups
})
