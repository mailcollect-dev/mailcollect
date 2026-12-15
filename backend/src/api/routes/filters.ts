// Per-user filter routes (PROJECT_NOTES: Per-User Filters). CRUD plus the
// retroactive "run filters on existing messages" action, evaluated through
// core's planFilters (visibility first, then ordered filters with stop flag)
// and applied via MessageStore.applyFilterActions.
//
// NOTE: shared has no FilterCreateRequest schema; these payload schemas are
// api-local compositions of the shared ConditionGroup/FilterAction validators.
// Deliberately additive so shared stays untouched.
import type { FastifyInstance } from 'fastify'
import { ConditionGroup, FilterAction, z } from '@mailcollect/shared'
import type { ViewerContext } from '../auth.js'
import { emailFromMeta } from '../context.js'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })
const FilterCreateBody = z.object({
  match: ConditionGroup,
  actions: FilterAction.array().min(1),
  stop: z.boolean().optional(),
  order: z.number().int().min(0).optional(),
})
const FilterUpdateBody = z.object({
  match: ConditionGroup.optional(),
  actions: FilterAction.array().min(1).optional(),
  stop: z.boolean().optional(),
  order: z.number().int().min(0).optional(),
})

export function registerFilterRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage, bus, rules } = ctx

  app.get('/filters', async (req) => {
    const viewer = viewerOf(req)
    return { items: await storage.admin.listFilters(viewer.userId) }
  })

  app.post('/filters', async (req, reply) => {
    const viewer = viewerOf(req)
    const body = parseInput(FilterCreateBody, req.body, 'filter')
    const created = await storage.admin.createFilter({
      userId: viewer.userId,
      match: body.match,
      actions: body.actions,
      stop: body.stop,
      order: body.order,
    })
    reply.code(201)
    return created
  })

  app.patch('/filters/:id', async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'filter id')
    const body = parseInput(FilterUpdateBody, req.body, 'filter')
    const existing = (await storage.admin.listFilters(viewer.userId)).find((f) => f.id === id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such filter: ${id}`)
    await storage.admin.updateFilter(id, viewer.userId, {
      match: body.match,
      actions: body.actions,
      stop: body.stop,
      order: body.order,
    })
    return (await storage.admin.listFilters(viewer.userId)).find((f) => f.id === id) ?? existing
  })

  app.delete('/filters/:id', async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'filter id')
    const deleted = await storage.admin.deleteFilter(id, viewer.userId)
    if (!deleted) throw new ApiError(404, 'NOT_FOUND', `no such filter: ${id}`)
    return { ok: true }
  })

  // Retroactive run: page through the caller's visible messages, plan filters
  // per message (RulesEngine.planFilters), apply actions through the store.
  app.post('/filters/run', async (req) => {
    const viewer = viewerOf(req)
    const result = await runFiltersRetroactive(ctx, viewer)
    return result
  })
}

/** Shared by POST /filters/run; also usable by the ingest subscriber. */
export async function runFiltersRetroactive(
  ctx: ApiContext,
  viewer: ViewerContext,
): Promise<{ messagesProcessed: number; messagesChanged: number; filtersApplied: number }> {
  const { storage, bus, rules } = ctx
  const filters = await storage.admin.listFilters(viewer.userId)
  if (filters.length === 0) return { messagesProcessed: 0, messagesChanged: 0, filtersApplied: 0 }

  const rulesList = await storage.admin.listRules()
  void rulesList // list() already enforces visibility; rules only gate ingest-time runs
  let processed = 0
  let changed = 0
  let applied = 0
  let cursor: string | undefined
  do {
    const page = await storage.messages.list(viewer.userId, { limit: 200, cursor })
    for (const item of page.items) {
      processed += 1
      const parsed = await storage.messages.getParsed(item.id)
      if (!parsed) continue
      const plan = rules.planFilters(filters, emailFromMeta(parsed))
      if (plan.actions.length === 0) continue
      await storage.messages.applyFilterActions(viewer.userId, item.id, plan.actions)
      changed += 1
      applied += plan.appliedFilterIds.length
      bus.emit('state_changed', { userId: viewer.userId, messageId: item.id })
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)

  return { messagesProcessed: processed, messagesChanged: changed, filtersApplied: applied }
}

export function toEngineViewer(viewer: ViewerContext, groupIds: readonly string[]) {
  return viewer.kind === 'anonymous'
    ? ({ kind: 'anonymous' } as const)
    : ({ kind: 'user', userId: viewer.userId, isAdmin: viewer.role === 'admin', groupIds } as const)
}

/**
 * Ingest-time filter application (PROJECT_NOTES: filters run on arrival via
 * the same in-process event that drives WS push). Fault-isolated by the bus;
 * this must never reject ingestion (§6).
 */
export function registerIngestFilters(ctx: ApiContext): void {
  const { storage, bus, rules } = ctx
  bus.on('message_ingested', async ({ meta }) => {
    const rulesList = await storage.admin.listRules()
    const email = emailFromMeta(meta)
    for (const user of await storage.users.listUsers()) {
      const filters = await storage.admin.listFilters(user.id)
      if (filters.length === 0) continue
      const viewer = toEngineViewer(
        { kind: 'user', userId: user.id, role: user.role, via: 'none' },
        ctx.groupIdsFor(user.id),
      )
      const decision = rules.processFiltersFor(email, rulesList, viewer, filters)
      if (!decision.visible || decision.plan.actions.length === 0) continue
      await storage.messages.applyFilterActions(user.id, meta.id, decision.plan.actions)
      bus.emit('state_changed', { userId: user.id, messageId: meta.id })
    }
  })
}
