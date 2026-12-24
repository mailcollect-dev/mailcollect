import { WebhookCreateRequest } from '@mailcollect/shared'
import type { Webhook } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'

// Shared contract (WebhookCreateRequest): url restricted to http(s), boundTarget
// is the union object { kind: rule|anonymous|user|group, ... }, attempts 1..20.
// integ-fix2 H3: the RECORD serializes the target as `binding` + hasSecret flag
// + maxAttempts (shared WebhookView == real backend wire), while the REQUEST
// field stays boundTarget exactly like the backend.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const body = await parseBody(event, WebhookCreateRequest)
  const d = db()
  const t = body.boundTarget
  if (t.kind === 'rule' && !d.rules.some(r => r.id === t.ruleId)) fail('VALIDATION', `Unknown rule: ${t.ruleId}`)
  if (t.kind === 'user' && !d.users.some(u => u.id === t.userId)) fail('VALIDATION', `Unknown user: ${t.userId}`)
  if (t.kind === 'group' && !d.groups.some(g => g.id === t.groupId)) fail('VALIDATION', `Unknown group: ${t.groupId}`)
  const now = new Date().toISOString()
  const webhook: Webhook = {
    id: nextId('wh'),
    url: body.url,
    binding: body.boundTarget,
    hasSecret: Boolean(body.secret),
    maxAttempts: body.attempts,
    enabled: body.enabled,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    namespaceId: 'default',
    ownerUserId: null,
  }
  d.webhooks.push(webhook)
  audit(admin.email, 'webhook.create', webhook.url)
  return webhook
})
