import type { AdminSettings } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler((event): AdminSettings => {
  requireAdmin(event)
  return db().settings
})
