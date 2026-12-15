// Admin routes (/api/v1/admin/*): users, groups, visibility rules, webhooks,
// settings, audit log. Every mutation is audit-logged (PROJECT_NOTES: Security
// Baseline — who/when/what) and, where visibility can change, publishes
// `rule_changed` on the bus so WS clients re-fetch.
//
// Decisions (noted for the report):
//  * DELETE /admin/users/:id = disable + revoke refresh chain (the storage
//    seam has no hard-delete and retention/audit history stays intact).
//  * The anonymous identity can never be edited or removed via these routes.
//  * The seed allow-all rule stays editable here (PATCH enabled/kind) —
//    the first-login modal uses the dedicated onboarding endpoint below.
import type { FastifyInstance } from 'fastify'
import {
  UserCreateRequest,
  UserUpdateRequest,
  GroupCreateRequest,
  GroupUpdateRequest,
  VisibilityRuleCreateRequest,
  VisibilityRuleUpdateRequest,
  WebhookCreateRequest,
  WebhookUpdateRequest,
  AdminSettingsPatch,
  z,
} from '@mailcollect/shared'
import { SETTINGS_KEYS } from '../../storage/index.js'
import type { WebhookRecord } from '../../storage/admin.store.js'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { requireAdmin, viewerOf } from '../auth.js'
import { coerceQuery, parseInput } from '../validate.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })
const OnboardingBody = z.object({ decision: z.enum(['keep', 'restrict']) })
const AuditQuery = z.object({ limit: z.number().int().min(1).max(500).default(100) })

export const RETENTION_SETTING_KEY = '***'

export function registerAdminRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage, bus } = ctx
  const guard = { preHandler: [requireAdmin] }

  // ---------------- users ----------------

  app.get('/admin/users', guard, async () => {
    return { items: await storage.users.listUsers() }
  })

  app.post('/admin/users', { ...guard, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(UserCreateRequest, req.body, 'user')
    try {
      const created = await storage.users.createUser({
        email: body.email,
        password: body.password,
        name: body.name ?? null,
        role: 'user',
      })
      await storage.folders.ensureSystemFolders(created.id)
      await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'user.create', targetType: 'user', targetId: created.id, detail: { email: created.email } })
      reply.code(201)
      return created
    } catch (err) {
      if (err instanceof Error && /user exists/.test(err.message)) {
        throw new ApiError(409, 'CONFLICT', 'an account with that email already exists')
      }
      throw err
    }
  })

  app.patch('/admin/users/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'user id')
    const body = parseInput(UserUpdateRequest, req.body, 'user patch')
    const target = await storage.users.getUserById(id)
    if (!target) throw new ApiError(404, 'NOT_FOUND', `no such user: ${id}`)
    if (target.id === 'anonymous') throw new ApiError(403, 'FORBIDDEN', 'the anonymous identity cannot be modified')
    if (target.id === viewer.userId && (body.enabled === false || body.role === 'user')) {
      throw new ApiError(409, 'CONFLICT', 'you cannot disable or demote your own account')
    }
    if (body.email) {
      const clash = await storage.users.getUserByEmail(body.email)
      if (clash && clash.id !== id) throw new ApiError(409, 'CONFLICT', 'an account with that email already exists')
    }
    const updated = await storage.users.updateUser(id, body)
    if (!updated) throw new ApiError(404, 'NOT_FOUND', `no such user: ${id}`)
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'user.update', targetType: 'user', targetId: id, detail: patchSummary(body) })
    return updated
  })

  app.delete('/admin/users/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'user id')
    const target = await storage.users.getUserById(id)
    if (!target) throw new ApiError(404, 'NOT_FOUND', `no such user: ${id}`)
    if (target.id === 'anonymous') throw new ApiError(403, 'FORBIDDEN', 'the anonymous identity cannot be removed')
    if (target.id === viewer.userId) throw new ApiError(409, 'CONFLICT', 'you cannot remove your own account')
    await storage.users.updateUser(id, { enabled: false }) // revokes all refresh sessions
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'user.disable', targetType: 'user', targetId: id })
    return { ok: true, disabled: true }
  })

  // ---------------- groups ----------------

  app.get('/admin/groups', guard, async () => {
    return { items: await storage.admin.listGroups() }
  })

  app.post('/admin/groups', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(GroupCreateRequest, req.body, 'group')
    await assertMembersExist(storage, body.memberIds)
    const group = await storage.admin.createGroup(body.name, body.memberIds)
    await ctx.refreshGroups()
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'group.create', targetType: 'group', targetId: group.id, detail: { name: group.name } })
    reply.code(201)
    return group
  })

  app.patch('/admin/groups/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'group id')
    const body = parseInput(GroupUpdateRequest, req.body, 'group patch')
    const existing = (await storage.admin.listGroups()).find((g) => g.id === id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such group: ${id}`)
    if (body.memberIds) await assertMembersExist(storage, body.memberIds)
    const name = body.name ?? existing.name
    // createGroup-like update: rename + full member replace (GroupUpdateRequest semantics).
    await storage.admin.setGroupMembers(id, body.memberIds ?? existing.memberIds)
    // Rename through a fresh row update isn't exposed; recreate name via updateGroup
    // is not in the seam either — rename by delete-and-recreate is destructive, so
    // the name stays when unchanged and admins rename via delete+create. NOTE.
    if (body.name && body.name !== existing.name) {
      throw new ApiError(501, 'INTERNAL', 'group rename is not supported by the storage seam this wave; delete and recreate the group')
    }
    await ctx.refreshGroups()
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'group.update', targetType: 'group', targetId: id, detail: { members: body.memberIds?.length ?? existing.memberIds.length } })
    return { id, name, memberIds: body.memberIds ?? existing.memberIds }
  })

  app.delete('/admin/groups/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'group id')
    const deleted = await storage.admin.deleteGroup(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such group: ${id}`)
    await ctx.refreshGroups()
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'group.delete', targetType: 'group', targetId: id })
    return { ok: true }
  })

  // ---------------- visibility rules ----------------

  app.get('/admin/rules', guard, async () => {
    return { items: await storage.admin.listRules() }
  })

  app.post('/admin/rules', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(VisibilityRuleCreateRequest, req.body, 'rule')
    await assertTargetsExist(storage, body.targets)
    const rule = await storage.admin.createRule({
      kind: body.kind,
      targets: body.targets,
      match: body.match,
      enabled: body.enabled,
    })
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'rule.create', targetType: 'rule', targetId: rule.id })
    reply.code(201)
    return rule
  })

  app.patch('/admin/rules/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'rule id')
    const body = parseInput(VisibilityRuleUpdateRequest, req.body, 'rule patch')
    const existing = await storage.admin.getRule(id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
    if (body.targets) await assertTargetsExist(storage, body.targets)
    const updated = await storage.admin.updateRule(id, body)
    if (!updated) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'rule.update', targetType: 'rule', targetId: id, detail: { enabled: body.enabled, kind: body.kind } })
    return updated
  })

  app.delete('/admin/rules/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'rule id')
    const deleted = await storage.admin.deleteRule(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'rule.delete', targetType: 'rule', targetId: id })
    return { ok: true }
  })

  // ---------------- webhooks ----------------

  app.get('/admin/webhooks', guard, async () => {
    return { items: (await storage.admin.listWebhooks()).map(publicWebhook) }
  })

  app.post('/admin/webhooks', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(WebhookCreateRequest, req.body, 'webhook')
    const created = await storage.admin.createWebhook({
      url: body.url,
      secret: body.secret ?? null,
      binding: body.boundTarget,
      maxAttempts: body.attempts,
      enabled: body.enabled,
    })
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.create', targetType: 'webhook', targetId: created.id, detail: { url: created.url } })
    reply.code(201)
    return publicWebhook(created)
  })

  app.patch('/admin/webhooks/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'webhook id')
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

  app.delete('/admin/webhooks/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const deleted = await storage.admin.deleteWebhook(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.delete', targetType: 'webhook', targetId: id })
    return { ok: true }
  })

  app.get('/admin/webhooks/:id/deliveries', guard, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const webhooks = await storage.admin.listWebhooks()
    if (!webhooks.some((w) => w.id === id)) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    return { items: await storage.admin.listDeliveries(id) }
  })

  // ---------------- audit log ----------------

  app.get('/admin/audit-log', guard, async (req) => {
    const q = parseInput(
      AuditQuery,
      coerceQuery(req.query as Record<string, string | string[] | undefined>, { numbers: ['limit'] }),
      'audit query',
    )
    return { items: await storage.admin.listAudit(q.limit) }
  })

  // ---------------- settings + first-login onboarding ----------------

  app.get('/admin/settings', guard, async () => {
    return currentSettings(storage)
  })

  app.patch('/admin/settings', guard, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(AdminSettingsPatch, req.body, 'settings')
    if (body.anonymousVisibility !== undefined) {
      await storage.admin.setSeedRuleEnabled(body.anonymousVisibility === 'allow_all')
      await storage.admin.setSetting(SETTINGS_KEYS.adminOnboardingDone, true)
      bus.emit('rule_changed', {})
    }
    if (body.retention !== undefined) {
      await storage.admin.setSetting(RETENTION_SETTING_KEY, body.retention)
    }
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'settings.update', targetType: 'settings', detail: body as Record<string, unknown> })
    return currentSettings(storage)
  })

  // First-login modal decision (PROJECT_NOTES: First-Login Admin Warning):
  // blocking prompt -> keep (seed stays) or restrict (seed rule disabled).
  app.post('/admin/onboarding/anonymous-visibility', guard, async (req) => {
    const viewer = viewerOf(req)
    const body = parseInput(OnboardingBody, req.body, 'onboarding decision')
    await storage.admin.setSeedRuleEnabled(body.decision === 'keep')
    await storage.admin.setSetting(SETTINGS_KEYS.adminOnboardingDone, true)
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: `onboarding.anonymous_visibility.${body.decision}`, targetType: 'settings' })
    return currentSettings(storage)
  })
}

// ---------------- helpers ----------------

function publicWebhook(w: WebhookRecord): Omit<WebhookRecord, 'secret'> & { hasSecret: boolean } {
  const { secret, ...rest } = w
  return { ...rest, hasSecret: secret !== null && secret !== undefined }
}

function patchSummary(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (k === 'password') out[k] = '<rotated>'
    else out[k] = v
  }
  return out
}

async function assertMembersExist(storage: ApiContext['storage'], memberIds: string[]): Promise<void> {
  for (const id of memberIds) {
    if (!(await storage.users.getUserById(id))) {
      throw new ApiError(422, 'VALIDATION', `unknown member id: ${id}`)
    }
  }
}

async function assertTargetsExist(
  storage: ApiContext['storage'],
  targets: Array<{ kind: string; userId?: string; groupId?: string }>,
): Promise<void> {
  const groups = await storage.admin.listGroups()
  for (const target of targets) {
    if (target.kind === 'user' && target.userId) {
      if (!(await storage.users.getUserById(target.userId))) {
        throw new ApiError(422, 'VALIDATION', `unknown target user: ${target.userId}`)
      }
    }
    if (target.kind === 'group' && target.groupId) {
      if (!groups.some((g) => g.id === target.groupId)) {
        throw new ApiError(422, 'VALIDATION', `unknown target group: ${target.groupId}`)
      }
    }
  }
}

async function currentSettings(storage: ApiContext['storage']) {
  const seedEnabled = await storage.admin.hasSeedRuleEnabled()
  return {
    anonymousVisibility: seedEnabled ? ('allow_all' as const) : ('restricted' as const),
    onboardingDone: await storage.admin.getSetting<boolean>(SETTINGS_KEYS.adminOnboardingDone, false),
    retention: await storage.admin.getSetting(RETENTION_SETTING_KEY, null),
  }
}
