import { WebhookUpdateRequest } from '@mailcollect/shared'
import type { Webhook } from '#shared/types'
import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

// integ-fix2 H3: record wire shape == backend WebhookView (binding, hasSecret,
// maxAttempts, updatedAt). Request field stays boundTarget (shared contract).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const webhook = d.webhooks.find(w => w.id === id)
  if (!webhook) fail('NOT_FOUND', 'Webhook not found')
  const body = await parseBody(event, WebhookUpdateRequest)
  const t = body.boundTarget
  if (t) {
    if (t.kind === 'rule' && !d.rules.some(r => r.id === t.ruleId)) fail('VALIDATION', `Unknown rule: ${t.ruleId}`)
    if (t.kind === 'user' && !d.users.some(u => u.id === t.userId)) fail('VALIDATION', `Unknown user: ${t.userId}`)
    if (t.kind === 'group' && !d.groups.some(g => g.id === t.groupId)) fail('VALIDATION', `Unknown group: ${t.groupId}`)
    webhook.binding = t
  }
  if (body.url !== undefined) webhook.url = body.url
  if (body.secret !== undefined) webhook.hasSecret = body.secret !== null
  if (body.attempts !== undefined) webhook.maxAttempts = body.attempts
  if (body.enabled !== undefined) webhook.enabled = body.enabled
  webhook.updatedAt = new Date().toISOString()
  audit(admin.email, 'webhook.update', `${webhook.url} enabled=${webhook.enabled}`)
  return webhook
})
