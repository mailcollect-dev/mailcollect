import { z } from 'zod'
import type { Webhook } from '#shared/types'
import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

const PatchWebhook = z.object({ enabled: z.boolean().optional() })

export default defineEventHandler(async (event): Promise<Webhook> => {
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const webhook = d.webhooks.find(w => w.id === id)
  if (!webhook) fail('NOT_FOUND', 'Webhook not found')
  const body = await parseBody(event, PatchWebhook)
  if (body.enabled !== undefined) webhook.enabled = body.enabled
  audit(admin.email, 'webhook.update', `${webhook.url} enabled=${webhook.enabled}`)
  return webhook
})
