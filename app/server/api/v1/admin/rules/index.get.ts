import type { VisibilityRule } from '@mailcollect/shared'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler((event): VisibilityRule[] => {
  requireAdmin(event)
  return db().rules
})
