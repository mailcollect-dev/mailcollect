import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const webhook = d.webhooks.find(w => w.id === id)
  if (!webhook) fail('NOT_FOUND', 'Webhook not found')
  d.webhooks = d.webhooks.filter(w => w.id !== id)
  d.deliveries = d.deliveries.filter(x => x.webhookId !== id)
  audit(admin.email, 'webhook.delete', webhook.url)
  return { ok: true }
})
