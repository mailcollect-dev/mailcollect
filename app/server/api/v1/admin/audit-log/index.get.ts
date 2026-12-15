import type { AuditEntry } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler((event): AuditEntry[] => {
  requireAdmin(event)
  return db().audit.slice(0, 200)
})
