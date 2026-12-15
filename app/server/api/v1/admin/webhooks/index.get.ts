import type { Webhook } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler((event): Webhook[] => {
  requireAdmin(event)
  return db().webhooks
})
