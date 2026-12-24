import { WebhookUpdateRequest } from '@mailcollect/shared'
import { requireAuthed } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const id = getRouterParam(event, 'id') ?? ''
  const hook = db().webhooks.find(w => w.id === id && w.ownerUserId === user.id)
  if (!hook) fail('NOT_FOUND', `no such webhook: ${id}`)
  const body = await parseBody(event, WebhookUpdateRequest)
  if (body.url !== undefined) hook.url = body.url
  if (body.boundTarget !== undefined) hook.binding = body.boundTarget
  if (body.attempts !== undefined) hook.maxAttempts = body.attempts
  if (body.enabled !== undefined) hook.enabled = body.enabled
  if (body.secret !== undefined) hook.hasSecret = body.secret !== null
  hook.updatedAt = new Date().toISOString()
  return hook
})
