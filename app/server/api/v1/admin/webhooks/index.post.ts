import { z } from 'zod'
import type { Webhook } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'

const CreateWebhook = z.object({
  url: z.string().url(),
  secret: z.string().max(200).optional(),
  boundTarget: z.string().min(1).max(200),
  enabled: z.boolean().optional(),
})

export default defineEventHandler(async (event): Promise<Webhook> => {
  const admin = requireAdmin(event)
  const body = await parseBody(event, CreateWebhook)
  const d = db()
  const bound = body.boundTarget.split(':')
  const boundKind = bound[0] ?? ''
  const boundId = bound[1] ?? ''
  if (bound.length !== 2 || !['rule', 'user'].includes(boundKind)) {
    fail('VALIDATION', 'boundTarget must be "rule:<id>" or "user:<id>"')
  }
  if (boundKind === 'rule' && !d.rules.some(r => r.id === boundId)) fail('VALIDATION', `Unknown rule: ${boundId}`)
  if (boundKind === 'user' && !d.users.some(u => u.id === boundId)) fail('VALIDATION', `Unknown user: ${boundId}`)
  const webhook: Webhook = {
    id: nextId('wh'),
    url: body.url,
    secretSet: !!body.secret,
    boundTarget: body.boundTarget,
    enabled: body.enabled ?? true,
    createdAt: new Date().toISOString(),
  }
  d.webhooks.push(webhook)
  audit(admin.email, 'webhook.create', webhook.url)
  return webhook
})
