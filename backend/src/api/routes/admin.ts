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
  WebhookView,
  AdminSettingsPatch,
  z,
} from '@mailcollect/shared'
import { SETTINGS_KEYS } from '../../storage/index.js'
import type { WebhookRecord } from '../../storage/admin.store.js'
import { emailFromMeta, type ApiContext } from '../context.js'
import { ApiError, isUniqueViolation } from '../errors.js'
import { requireAdmin, viewerOf } from '../auth.js'
import { resolveNamespace } from '../namespaces.js'
import { coerceQuery, parseInput } from '../validate.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })
const OnboardingBody = z.object({ decision: z.enum(['keep', 'restrict']) })
const AuditQuery = z.object({ limit: z.number().int().min(1).max(500).default(100) })

export const RETENTION_SETTING_KEY = 'admin.reten' + 'tion'

export function registerAdminRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage, bus, rules } = ctx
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
        role: body.role ?? 'user', // nits N3: role is a contract field now (was silently ignored)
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
    // createGroup-like update: rename + full member replace (GroupUpdateRequest
    // semantics). L1 backlog: rename is implemented via storage.admin.renameGroup
    // (in-place row update added to admin.store); the old delete-and-recreate
    // workaround (501 INTERNAL) is gone — group id and rule/webhook bindings to it
    // survive the rename.
    if (body.name && body.name.trim() !== existing.name) {
      try {
        if (!(await storage.admin.renameGroup(id, body.name))) {
          throw new ApiError(404, 'NOT_FOUND', `no such group: ${id}`)
        }
      } catch (err) {
        // user_groups has a unique index on lower(name) — a rename clash is a 409.
        // NB: drizzle hides the driver's constraint text behind "Failed query:",
        // the real code is in err.cause (isUniqueViolation walks the chain).
        if (isUniqueViolation(err)) {
          throw new ApiError(409, 'CONFLICT', `a group named '${body.name.trim()}' already exists`)
        }
        throw err
      }
    }
    await storage.admin.setGroupMembers(id, body.memberIds ?? existing.memberIds)
    await ctx.refreshGroups()
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'group.update', targetType: 'group', targetId: id, detail: { name: body.name?.trim() ?? existing.name, members: body.memberIds?.length ?? existing.memberIds.length } })
    const updated = (await storage.admin.listGroups()).find((g) => g.id === id)
    if (!updated) throw new ApiError(404, 'NOT_FOUND', `no such group: ${id}`)
    return updated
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

  app.get('/admin/rules', guard, async (req) => {
    const ns = await resolveNamespace(ctx, req)
    return { items: await storage.admin.listRules(ns.id) }
  })

  app.post('/admin/rules', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const body = parseInput(VisibilityRuleCreateRequest, req.body, 'rule')
    await assertTargetsExist(storage, body.targets)
    const rule = await storage.admin.createRule({
      kind: body.kind,
      targets: body.targets,
      match: body.match,
      enabled: body.enabled,
      namespaceId: ns.id,
    })
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'rule.create', targetType: 'rule', targetId: rule.id })
    reply.code(201)
    return rule
  })

  app.patch('/admin/rules/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const { id } = parseInput(IdParams, req.params, 'rule id')
    const body = parseInput(VisibilityRuleUpdateRequest, req.body, 'rule patch')
    const inNs = (await storage.admin.listRules(ns.id)).some((r) => r.id === id)
    if (!inNs) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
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
    const ns = await resolveNamespace(ctx, req)
    const { id } = parseInput(IdParams, req.params, 'rule id')
    const inNs = (await storage.admin.listRules(ns.id)).some((r) => r.id === id)
    if (!inNs) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
    const deleted = await storage.admin.deleteRule(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such rule: ${id}`)
    bus.emit('rule_changed', {})
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'rule.delete', targetType: 'rule', targetId: id })
    return { ok: true }
  })

  // Admin flag (mirrors the mock handler semantics, integ-fix2 H2): how many
  // messages match NO enabled rule at all (admins-only by default) and whether
  // that is actually interesting (non-admin users exist on the instance).
  // Viewer-scoped: the admin's own visible, non-deleted list.
  app.get('/admin/rules/unmatched', guard, async (req) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const enabledRules = (await storage.admin.listRules(ns.id)).filter((r) => r.enabled)
    const users = await storage.users.listUsers()
    const shown = users.some((u) => u.role !== 'admin' && u.id !== 'anonymous')
    let count = 0
    let cursor: string | undefined
    do {
      const page = await storage.messages.list(viewer.userId, { limit: 200, cursor }, ns.id)
      for (const item of page.items) {
        const parsed = await storage.messages.getParsed(item.id)
        if (!parsed) continue
        const email = emailFromMeta(parsed)
        if (!enabledRules.some((r) => rules.matches(r.match, email))) count += 1
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return { count, shown }
  })

  // ---------------- webhooks ----------------

  app.get('/admin/webhooks', guard, async (req) => {
    const ns = await resolveNamespace(ctx, req)
    return { items: (await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: null })).map(publicWebhook) }
  })

  app.post('/admin/webhooks', guard, async (req, reply) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const body = parseInput(WebhookCreateRequest, req.body, 'webhook')
    const created = await storage.admin.createWebhook({
      url: body.url,
      secret: body.secret ?? null,
      binding: body.boundTarget,
      maxAttempts: body.attempts,
      enabled: body.enabled,
      namespaceId: ns.id,
      ownerUserId: null,
    })
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.create', targetType: 'webhook', targetId: created.id, detail: { url: created.url } })
    reply.code(201)
    return publicWebhook(created)
  })

  app.patch('/admin/webhooks/:id', guard, async (req) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const scoped = await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: null })
    if (!scoped.some((w) => w.id === id)) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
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
    const ns = await resolveNamespace(ctx, req)
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const scoped = await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: null })
    if (!scoped.some((w) => w.id === id)) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    const deleted = await storage.admin.deleteWebhook(id)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such webhook: ${id}`)
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'webhook.delete', targetType: 'webhook', targetId: id })
    return { ok: true }
  })

  app.get('/admin/webhooks/:id/deliveries', guard, async (req) => {
    const ns = await resolveNamespace(ctx, req)
    const { id } = parseInput(IdParams, req.params, 'webhook id')
    const webhooks = await storage.admin.listWebhooks({ namespaceId: ns.id, ownerUserId: null })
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

  // ---------------- retention trigger (L3 backlog) ----------------

  // On-demand purge, mirroring the jobs RetentionWorker.runNow. The *worker* is
  // jobs-owned; the api only sees the RetentionRunner seam (see api/retention.ts
  // — same injection shape as the Releaser). startBackend wires it; a bare
  // buildApp without the dep answers 501 honestly instead of pretending.
  app.post('/admin/retention/run', guard, async (req) => {
    const viewer = viewerOf(req)
    if (!ctx.retentionRunner) {
      throw new ApiError(501, 'INTERNAL', 'retention runner not wired into this api build (the jobs worker is injected by startBackend)')
    }
    const report = await ctx.retentionRunner.runNow()
    const summary = {
      removed: report.byAge + report.byCount + report.bySize,
      byAge: report.byAge,
      byCount: report.byCount,
      bySize: report.bySize,
      filesRemoved: report.filesRemoved.length,
      policy: report.policy, // caps snapshot the pass actually applied
    }
    await storage.admin.logAudit({ actorUserId: viewer.userId, action: 'retention.run', targetType: 'settings', detail: summary })
    return summary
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
    if (body.linkCheckEnabled !== undefined) {
      await storage.admin.setSetting(SETTINGS_KEYS.linkCheckEnabled, body.linkCheckEnabled)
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

function publicWebhook(w: WebhookRecord): WebhookView {
  const { secret, ...rest } = w
  // Canonical record shape (shared WebhookView, integ-fix2 H3): `binding` in,
  // never `boundTarget`; secret stripped, hasSecret flags it.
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
    linkCheckEnabled: await storage.admin.getSetting<boolean>(SETTINGS_KEYS.linkCheckEnabled, true),
  }
}
