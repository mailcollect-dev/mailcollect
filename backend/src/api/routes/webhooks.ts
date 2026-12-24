// Personal webhooks (post-v1 "Per-User Webhooks"): signed-in users configure
// their own outbound webhooks, scoped to the current namespace and only fired
// for messages visible to them (worker gate). Same payload + HMAC signing as
// admin webhooks; admin webhooks stay under /admin/webhooks (owner NULL).
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { WebhookCreateRequest, WebhookUpdateRequest, z } from '@mailcollect/shared'
import type { ApiContext } from '../context.js'
import type { WebhookRecord } from '../../storage/admin.store.js'
import { ApiError } from '../errors.js'
import { requireUser, viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'
import { resolveNamespace } from '../namespaces.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })

function publicWebhook(w: WebhookRecord) {
  const { secret, ...rest } = w
  return { ...rest, hasSecret: secret !== null && secret !== undefined }
}

export function registerPersonalWebhookRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx
  const guard = { preHandler: [requireUser] }

  async function owned(req: FastifyRequest, id: string): Promise<{ viewer: ReturnType<typeof viewerOf>; namespaceId: string; hook: WebhookRecord }> {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const mine = await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: viewer.userId })
    const hook = mine.find((w) => w.id === id)
    if (!hook) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    return { viewer, namespaceId: ns.id, hook }
  }

  app.get('/webhooks', guard, async (req) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const items = await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: viewer.userId })
    return { items: items.map(publicWebhook) }
  })

  app.post('/webhooks', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const body = parseInput(WebhookCreateRequest, req.body, 'webhook')
    const bound = body.boundTarget
    if (bound.kind === 'rule') {
      const ruleId = bound.ruleId
      const inNs = (await storage.admin.listRules(ns.id)).some((r) => r.id === ruleId)
      if (!inNs) throw new ApiError(422, 'VALIDATION', `rule ${ruleId} does not exist in this namespace`)
    }
    const created = await storage.admin.createWebhook({
      url: body.url,
      secret: body.secret ?? null,
      binding: body.boundTarget,
      maxAttempts: body.attempts,
      enabled: body.enabled,
      namespaceId: ns.id,
      ownerUserId: viewer.userId,
    })
    await storage.admin.logAudit({
      actorUserId: viewer.userId,
      action: 'webhook.create',
      targetType: 'webhook',
      targetId: created.id,
      detail: { url: created.url, personal: true },
    })
    reply.code(201)
    return publicWebhook(created)
  })

  app.patch('/webhooks/:id', guard, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const { viewer } = await owned(req, id)
    const body = parseInput(WebhookUpdateRequest, req.body, 'webhook patch')
    const updated = await storage.admin.updateWebhook(id, {
      url: body.url,
      secret: body.secret === null ? null : body.secret,
      binding: body.boundTarget,
      maxAttempts: body.attempts,
      enabled: body.enabled,
    })
    if (!updated) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.update', targetType: 'webhook', targetId: id })
    return publicWebhook(updated)
  })

  app.delete('/webhooks/:id', guard, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const { viewer } = await owned(req, id)
    const deleted = await storage.admin.deleteWebhook(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.delete', targetType: 'webhook', targetId: id })
    return { ok: true }
  })

  app.get('/webhooks/:id/deliveries', guard, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    await owned(req, id)
    return { items: await storage.admin.listDeliveries(id) }
  })
}
