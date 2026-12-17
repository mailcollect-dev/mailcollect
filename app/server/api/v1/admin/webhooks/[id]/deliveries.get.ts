import type { WebhookDelivery } from '#shared/types'
import { requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  if (!d.webhooks.some(w => w.id === id)) fail('NOT_FOUND', 'Webhook not found')
  return {
    items: d.deliveries
      .filter(x => x.webhookId === id)
      .sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt))
      .slice(0, 100),
  }
})
