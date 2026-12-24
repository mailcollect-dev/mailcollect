import { WebhookCreateRequest } from '@mailcollect/shared'
import { requireAuthed, audit } from '../../../utils/auth'
import { fail, parseBody } from '../../../utils/http'
import { db, nextId } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const body = await parseBody(event, WebhookCreateRequest)
  const d = db()
  const t = body.boundTarget
  if (t.kind === 'rule' && !d.rules.some(r => r.id === t.ruleId)) fail('VALIDATION', `Unknown rule: ${t.ruleId}`)
  if (t.kind === 'user' && !d.users.some(u => u.id === t.userId)) fail('VALIDATION', `Unknown user: ${t.userId}`)
  if (t.kind === 'group' && !d.groups.some(g => g.id === t.groupId)) fail('VALIDATION', `Unknown group: ${t.groupId}`)
  const now = new Date().toISOString()
  const webhook = {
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
    ownerUserId: user.id,
  }
  d.webhooks.push(webhook)
  audit(user.email ?? user.id, 'webhook.create', webhook.url)
  setResponseStatus(event, 201)
  return webhook
})
