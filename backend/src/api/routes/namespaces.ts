// Namespace routes (post-v1 "Multiple Inboxes / Namespaces").
//
// GET /namespaces            — namespaces the current viewer may use (default
//                              + memberships; admins see all)
// Admin CRUD (/admin/namespaces, guarded): create/edit/delete namespaces with
// recipient-domain routing lists, and manage per-namespace membership.
import type { FastifyInstance } from 'fastify'
import {
  NamespaceCreateRequest,
  NamespaceUpdateRequest,
  NamespaceMembersPutRequest,
  NamespaceListResponse,
  z,
} from '@mailcollect/shared'
import type { ApiContext } from '../context.js'
import { ApiError, isUniqueViolation } from '../errors.js'
import { requireAdmin, viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })

export function registerNamespaceRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx
  const guard = { preHandler: [requireAdmin] }

  app.get('/namespaces', async (req) => {
    const viewer = viewerOf(req)
    const items = await storage.namespaces.accessibleFor({ userId: viewer.userId, role: viewer.role })
    return NamespaceListResponse.parse({ items })
  })

  app.get('/admin/namespaces', guard, async () => {
    return NamespaceListResponse.parse({ items: await storage.namespaces.list() })
  })

  app.post('/admin/namespaces', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(NamespaceCreateRequest, req.body, 'namespace')
    if (await storage.namespaces.getBySlug(body.slug)) {
      throw new ApiError(409, 'CONFLICT', `namespace slug already exists: ${body.slug}`)
    }
    const all = await storage.namespaces.list()
    for (const d of body.recipientDomains) {
      const owner = all.find((n) => n.recipientDomains.includes(d))
      if (owner) throw new ApiError(409, 'CONFLICT', `recipient domain ${d} is already mapped to namespace ${owner.slug}`)
    }
    let created
    try {
      created = await storage.namespaces.create({
        slug: body.slug,
        name: body.name,
        recipientDomains: body.recipientDomains,
      })
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiError(409, 'CONFLICT', `namespace slug already exists: ${body.slug}`)
      throw err
    }
    await storage.admin.logAudit({
      actorUserId: viewer.userId,
      action: 'namespace.create',
      targetType: 'namespace',
      targetId: created.id,
      detail: { slug: created.slug, recipientDomains: created.recipientDomains },
    })
    reply.code(201)
    return created
  })

  app.patch('/admin/namespaces/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'namespace id')
    const body = parseInput(NamespaceUpdateRequest, req.body, 'namespace patch')
    const existing = await storage.namespaces.getById(id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such namespace: ${id}`)
    if (body.recipientDomains) {
      const all = (await storage.namespaces.list()).filter((n) => n.id !== id)
      for (const d of body.recipientDomains) {
        const owner = all.find((n) => n.recipientDomains.includes(d))
        if (owner) throw new ApiError(409, 'CONFLICT', `recipient domain ${d} is already mapped to namespace ${owner.slug}`)
      }
    }
    const updated = await storage.namespaces.update(id, body)
    if (!updated) throw new ApiError(404, 'NOT_FOUND', `no such namespace: ${id}`)
    await storage.admin.logAudit({
      actorUserId: viewer.userId,
      action: 'namespace.update',
      targetType: 'namespace',
      targetId: id,
      detail: body as Record<string, unknown>,
    })
    return updated
  })

  app.delete('/admin/namespaces/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'namespace id')
    const existing = await storage.namespaces.getById(id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such namespace: ${id}`)
    if (existing.isDefault) throw new ApiError(409, 'CONFLICT', 'the default namespace cannot be deleted')
    if ((await storage.namespaces.countMessages(id)) > 0) {
      throw new ApiError(409, 'CONFLICT', 'namespace still contains messages; purge them before deleting it')
    }
    await storage.namespaces.remove(id)
    await storage.admin.logAudit({
      actorUserId: viewer.userId,
      action: 'namespace.delete',
      targetType: 'namespace',
      targetId: id,
    })
    return { ok: true }
  })

  app.get('/admin/namespaces/:id/members', guard, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'namespace id')
    if (!(await storage.namespaces.getById(id))) throw new ApiError(404, 'NOT_FOUND', `no such namespace: ${id}`)
    return { userIds: await storage.namespaces.listMembers(id) }
  })

  app.post('/admin/namespaces/:id/members', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'namespace id')
    const body = parseInput(NamespaceMembersPutRequest, req.body, 'namespace members')
    if (!(await storage.namespaces.getById(id))) throw new ApiError(404, 'NOT_FOUND', `no such namespace: ${id}`)
    for (const uid of body.userIds) {
      if (!(await storage.users.getUserById(uid))) throw new ApiError(422, 'VALIDATION', `unknown user: ${uid}`)
    }
    await storage.namespaces.setMembers(id, body.userIds)
    await storage.admin.logAudit({
      actorUserId: viewer.userId,
      action: 'namespace.members',
      targetType: 'namespace',
      targetId: id,
      detail: { userIds: body.userIds },
    })
    return { userIds: await storage.namespaces.listMembers(id) }
  })
}
