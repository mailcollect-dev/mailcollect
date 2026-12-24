import type { Webhook } from '#shared/types'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  return { items: db().webhooks.filter(w => !w.ownerUserId) }
})
