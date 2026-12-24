// Admin/config persistence: visibility rules, per-user filters, groups, settings,
// audit log and webhooks + delivery log. These tables back /api/v1/admin/* and the
// jobs layer; they live with the schema so nothing outside storage writes raw SQL.
import { sql } from 'drizzle-orm'
// ConditionGroup / FilterAction are used as runtime validators (they are zod schemas
// exported by @mailcollect/shared); the backend package has no direct zod dependency.
import { ConditionGroup, FilterAction } from '@mailcollect/shared'
import type { MessageFilter, RuleTarget, VisibilityRule } from '@mailcollect/shared'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { encodeJsonColumn, parseJsonColumn, ruleFromRow } from './visibility.js'
import { newId, nowIso } from './ids.js'
import { toBool, toInt, toStr, toStrOrNull } from './rows.js'
import { andAll, bare, excl, intLit } from './sql-dialect.js'

/**
 * What a webhook is bound to (PROJECT_NOTES Webhooks: "Each webhook is bound to an
 * explicit target"). Mirrors RuleTarget, plus the shared anonymous identity.
 */
export type WebhookBinding =
  | { kind: 'rule'; ruleId: string }
  | { kind: 'anonymous' }
  | { kind: 'user'; userId: string }
  | { kind: 'group'; groupId: string }

/** Narrow an arbitrary JSON value to a WebhookBinding (no zod import in this package). */
function parseBinding(value: unknown): WebhookBinding | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  switch (o.kind) {
    case 'rule':
      return typeof o.ruleId === 'string' && o.ruleId ? { kind: 'rule', ruleId: o.ruleId } : null
    case 'anonymous':
      return { kind: 'anonymous' }
    case 'user':
      return typeof o.userId === 'string' && o.userId ? { kind: 'user', userId: o.userId } : null
    case 'group':
      return typeof o.groupId === 'string' && o.groupId ? { kind: 'group', groupId: o.groupId } : null
    default:
      return null
  }
}

function requireBinding(value: unknown): WebhookBinding {
  const binding = parseBinding(value)
  if (!binding) throw new Error('webhook binding must be {kind:rule|anonymous|user|group} with its id')
  return binding
}

export interface WebhookRecord {
  id: string
  url: string
  secret: string | null
  binding: WebhookBinding
  maxAttempts: number
  enabled: boolean
  status: string
  createdAt: string
  updatedAt: string
  /** namespace scoping (post-v1 namespaces); 'default' for legacy rows. */
  namespaceId: string
  /** NULL = admin/instance webhook; set = personal webhook owned by that user. */
  ownerUserId: string | null
}

export interface DeliveryRecord {
  id: string
  webhookId: string
  messageId: string | null
  attempt: number
  statusCode: number | null
  status: 'ok' | 'failed' | 'pending'
  error: string | null
  durationMs: number | null
  createdAt: string
}

export interface GroupRecord {
  id: string
  name: string
  memberIds: string[]
}

export interface AuditEntry {
  id: string
  actorUserId: string | null
  action: string
  targetType: string | null
  targetId: string | null
  detail: unknown
  createdAt: string
}

export class SqlAdminStore {
  constructor(
    private readonly db: Db,
    private readonly schema: StorageSchema,
    private readonly logger?: Logger,
  ) {}

  // ---------------- visibility rules ----------------

  async listRules(namespaceId = 'default'): Promise<VisibilityRule[]> {
    const r = this.schema.visibilityRules
    const rows = await this.db.all(
      sql`select ${r.id} as id, ${r.kind} as kind, ${r.targetsJson} as targets_json,
                ${r.matchJson} as match_json, ${r.enabled} as enabled, ${r.isSeed} as is_seed
          from ${r} where ${r.namespaceId} = ${namespaceId}
          order by ${r.kind} desc, ${r.createdAt}, ${r.id}`,
    )
    const out: VisibilityRule[] = []
    for (const row of rows) {
      const rule = ruleFromRow(row, this.logger?.warn)
      if (rule) out.push(rule)
    }
    return out
  }

  async getRule(id: string): Promise<VisibilityRule | null> {
    const r = this.schema.visibilityRules
    const row = await this.db.get(
      sql`select ${r.id} as id, ${r.kind} as kind, ${r.targetsJson} as targets_json,
                ${r.matchJson} as match_json, ${r.enabled} as enabled, ${r.isSeed} as is_seed
          from ${r} where ${r.id} = ${id}`,
    )
    return row ? ruleFromRow(row, this.logger?.warn) : null
  }

  async createRule(input: {
    id?: string
    kind: 'allow' | 'deny'
    targets: RuleTarget[]
    match: ConditionGroup
    enabled?: boolean
    isSeed?: boolean
    namespaceId?: string
  }): Promise<VisibilityRule> {
    const r = this.schema.visibilityRules
    const id = input.id ?? newId('rule')
    const at = nowIso()
    const enabled = input.enabled ?? true
    await this.db.run(
      sql`insert into ${r} (${bare(r.id)}, ${bare(r.kind)}, ${bare(r.targetsJson)}, ${bare(r.matchJson)}, ${bare(r.enabled)}, ${bare(r.isSeed)}, ${bare(r.createdAt)}, ${bare(r.updatedAt)}, ${bare(r.namespaceId)})
          values (${id}, ${input.kind}, ${encodeJsonColumn(input.targets)}, ${encodeJsonColumn(input.match)},
                  ${enabled}, ${input.isSeed ?? false}, ${at}, ${at}, ${input.namespaceId ?? 'default'})`,
    )
    return {
      id,
      kind: input.kind,
      targets: input.targets,
      match: input.match,
      enabled,
    }
  }

  async updateRule(
    id: string,
    patch: Partial<Pick<VisibilityRule, 'kind' | 'targets' | 'match' | 'enabled'>>,
  ): Promise<VisibilityRule | null> {
    const current = await this.getRule(id)
    if (!current) return null
    const next: VisibilityRule = {
      ...current,
      ...patch,
      kind: patch.kind ?? current.kind,
      targets: patch.targets ?? current.targets,
      match: patch.match ?? current.match,
      enabled: patch.enabled ?? current.enabled,
    }
    const r = this.schema.visibilityRules
    await this.db.run(
      sql`update ${r} set ${bare(r.kind)} = ${next.kind}, ${bare(r.targetsJson)} = ${encodeJsonColumn(next.targets)},
              ${bare(r.matchJson)} = ${encodeJsonColumn(next.match)}, ${bare(r.enabled)} = ${next.enabled},
              ${bare(r.updatedAt)} = ${nowIso()}
          where ${r.id} = ${id}`,
    )
    return next
  }

  async deleteRule(id: string): Promise<boolean> {
    const r = this.schema.visibilityRules
    const res = await this.db.run(sql`delete from ${r} where ${r.id} = ${id}`)
    return res.changes > 0
  }

  /** The first-login modal flips the seeded allow-all rule instead of deleting it. */
  async setSeedRuleEnabled(enabled: boolean): Promise<void> {
    const r = this.schema.visibilityRules
    await this.db.run(
      sql`update ${r} set ${bare(r.enabled)} = ${enabled}, ${bare(r.updatedAt)} = ${nowIso()}
          where ${r.isSeed} = ${this.db.f.trueLit} and ${r.namespaceId} = 'default'`,
    )
  }

  async hasSeedRuleEnabled(): Promise<boolean> {
    const r = this.schema.visibilityRules
    const row = await this.db.get(
      sql`select count(*) as n from ${r} where ${r.isSeed} = ${this.db.f.trueLit} and ${r.enabled} = ${this.db.f.trueLit} and ${r.namespaceId} = 'default'`,
    )
    return toInt(row?.n) > 0
  }

  // ---------------- per-user filters ----------------

  async listFilters(userId: string): Promise<MessageFilter[]> {
    const mf = this.schema.messageFilters
    const rows = await this.db.all(
      sql`select ${mf.id} as id, ${mf.userId} as user_id, ${mf.sortOrder} as sort_order, ${mf.stop} as stop,
                ${mf.matchJson} as match_json, ${mf.actionsJson} as actions_json
          from ${mf} where ${mf.userId} = ${userId} order by ${mf.sortOrder} asc, ${mf.id} asc`,
    )
    const out: MessageFilter[] = []
    for (const row of rows) {
      const match = ConditionGroup.safeParse(parseJsonColumn(row.match_json))
      const rawActions = parseJsonColumn(row.actions_json)
      const parsedActions = Array.isArray(rawActions) ? rawActions.map((a) => FilterAction.safeParse(a)) : []
      if (!match.success || parsedActions.length === 0 || parsedActions.some((r) => !r.success)) {
        this.logger?.warn('ignoring malformed filter', { id: toStr(row.id) })
        continue
      }
      const actions = parsedActions.map((r) => r.data as FilterAction)
      out.push({
        id: toStr(row.id),
        userId: toStr(row.user_id),
        order: toInt(row.sort_order),
        stop: toBool(row.stop),
        match: match.data,
        actions,
      })
    }
    return out
  }

  async createFilter(input: {
    userId: string
    match: ConditionGroup
    actions: FilterAction[]
    stop?: boolean
    order?: number
  }): Promise<MessageFilter> {
    const mf = this.schema.messageFilters
    const id = newId('flt')
    const order = input.order ?? (await this.nextFilterOrder(input.userId))
    await this.db.run(
      sql`insert into ${mf} (${bare(mf.id)}, ${bare(mf.userId)}, ${bare(mf.sortOrder)}, ${bare(mf.stop)}, ${bare(mf.matchJson)}, ${bare(mf.actionsJson)}, ${bare(mf.createdAt)})
          values (${id}, ${input.userId}, ${order}, ${input.stop ?? false}, ${encodeJsonColumn(input.match)},
                  ${encodeJsonColumn(input.actions)}, ${nowIso()})`,
    )
    return {
      id,
      userId: input.userId,
      order,
      stop: input.stop ?? false,
      match: input.match,
      actions: input.actions,
    }
  }

  async updateFilter(
    id: string,
    userId: string,
    patch: Partial<Pick<MessageFilter, 'match' | 'actions' | 'stop' | 'order'>>,
  ): Promise<void> {
    const mf = this.schema.messageFilters
    const current = (await this.listFilters(userId)).find((x) => x.id === id)
    if (!current) return
    await this.db.run(
      sql`update ${mf} set ${bare(mf.matchJson)} = ${encodeJsonColumn(patch.match ?? current.match)},
              ${bare(mf.actionsJson)} = ${encodeJsonColumn(patch.actions ?? current.actions)},
              ${bare(mf.stop)} = ${patch.stop ?? current.stop}, ${bare(mf.sortOrder)} = ${patch.order ?? current.order}
          where ${mf.id} = ${id} and ${mf.userId} = ${userId}`,
    )
  }

  async deleteFilter(id: string, userId: string): Promise<boolean> {
    const mf = this.schema.messageFilters
    const res = await this.db.run(sql`delete from ${mf} where ${mf.id} = ${id} and ${mf.userId} = ${userId}`)
    return res.changes > 0
  }

  private async nextFilterOrder(userId: string): Promise<number> {
    const mf = this.schema.messageFilters
    const row = await this.db.get(
      sql`select coalesce(max(${mf.sortOrder}), -1) as m from ${mf} where ${mf.userId} = ${userId}`,
    )
    return toInt(row?.m, -1) + 1
  }

  // ---------------- groups ----------------

  async listGroups(): Promise<GroupRecord[]> {
    const g = this.schema.userGroups
    const gm = this.schema.groupMembers
    const groups = await this.db.all(sql`select ${g.id} as id, ${g.name} as name from ${g} order by ${g.name}`)
    const members = await this.db.all(
      sql`select ${gm.groupId} as group_id, ${gm.userId} as user_id from ${gm} order by ${gm.userId}`,
    )
    return groups.map((row) => ({
      id: toStr(row.id),
      name: toStr(row.name),
      memberIds: members.filter((m) => toStr(m.group_id) === toStr(row.id)).map((m) => toStr(m.user_id)),
    }))
  }

  async createGroup(name: string, memberIds: string[] = []): Promise<GroupRecord> {
    const g = this.schema.userGroups
    const id = newId('grp')
    await this.db.run(
      sql`insert into ${g} (${bare(g.id)}, ${bare(g.name)}, ${bare(g.createdAt)}) values (${id}, ${name.trim()}, ${nowIso()})`,
    )
    if (memberIds.length > 0) await this.setGroupMembers(id, memberIds)
    return { id, name: name.trim(), memberIds }
  }

  /**
   * Rename a group in place (members untouched). False = no such group.
   * Added for the critic L1 backlog: PATCH /admin/groups/:id rename previously
   * 501'd because only create/delete existed. A name that clashes on the
   * lower(name) unique index throws at the DB layer; the route maps it to 409.
   */
  async renameGroup(groupId: string, name: string): Promise<boolean> {
    const g = this.schema.userGroups
    const res = await this.db.run(
      sql`update ${g} set ${bare(g.name)} = ${name.trim()} where ${g.id} = ${groupId}`,
    )
    return res.changes > 0
  }

  async setGroupMembers(groupId: string, memberIds: string[]): Promise<void> {
    const gm = this.schema.groupMembers
    await this.db.transaction(async (tx) => {
      await tx.run(sql`delete from ${gm} where ${gm.groupId} = ${groupId}`)
      for (const userId of [...new Set(memberIds)]) {
        await tx.run(
          sql`insert into ${gm} (${bare(gm.groupId)}, ${bare(gm.userId)}, ${bare(gm.addedAt)}) values (${groupId}, ${userId}, ${nowIso()})
              on conflict do nothing`,
        )
      }
    })
  }

  async deleteGroup(groupId: string): Promise<boolean> {
    const g = this.schema.userGroups
    const res = await this.db.run(sql`delete from ${g} where ${g.id} = ${groupId}`)
    return res.changes > 0
  }

  // ---------------- settings ----------------

  async getSetting<T = unknown>(key: string, fallback: T): Promise<T> {
    const s = this.schema.settings
    const row = await this.db.get(sql`select ${s.valueJson} as value from ${s} where ${s.key} = ${key}`)
    if (!row) return fallback
    const parsed = parseJsonColumn(row.value)
    return parsed === undefined ? fallback : (parsed as T)
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    const s = this.schema.settings
    await this.db.run(
      sql`insert into ${s} (${bare(s.key)}, ${bare(s.valueJson)}, ${bare(s.updatedAt)}) values (${key}, ${encodeJsonColumn(value)}, ${nowIso()})
          on conflict (${bare(s.key)}) do update set ${bare(s.valueJson)} = ${excl(s.valueJson)}, ${bare(s.updatedAt)} = ${excl(s.updatedAt)}`,
    )
  }

  // ---------------- audit log ----------------

  async logAudit(input: {
    actorUserId?: string | null
    action: string
    targetType?: string | null
    targetId?: string | null
    detail?: unknown
  }): Promise<void> {
    const a = this.schema.auditLog
    await this.db.run(
      sql`insert into ${a} (${bare(a.id)}, ${bare(a.actorUserId)}, ${bare(a.action)}, ${bare(a.targetType)}, ${bare(a.targetId)}, ${bare(a.detailJson)}, ${bare(a.createdAt)})
          values (${newId('aud')}, ${input.actorUserId ?? null}, ${input.action}, ${input.targetType ?? null},
                  ${input.targetId ?? null}, ${input.detail === undefined ? null : encodeJsonColumn(input.detail)}, ${nowIso()})`,
    )
  }

  async listAudit(limit = 100): Promise<AuditEntry[]> {
    const a = this.schema.auditLog
    const rows = await this.db.all(
      sql`select ${a.id} as id, ${a.actorUserId} as actor_user_id, ${a.action} as action,
                ${a.targetType} as target_type, ${a.targetId} as target_id, ${a.detailJson} as detail_json,
                ${a.createdAt} as created_at
          from ${a} order by ${a.createdAt} desc, ${a.id} desc limit ${intLit(Math.max(1, limit))}`,
    )
    return rows.map((row) => ({
      id: toStr(row.id),
      actorUserId: toStrOrNull(row.actor_user_id),
      action: toStr(row.action),
      targetType: toStrOrNull(row.target_type),
      targetId: toStrOrNull(row.target_id),
      detail: parseJsonColumn(row.detail_json),
      createdAt: toStr(row.created_at),
    }))
  }

  // ---------------- webhooks ----------------

  async listWebhooks(filter?: { namespaceId?: string; ownerUserId?: string | null }): Promise<WebhookRecord[]> {
    const w = this.schema.webhooks
    const where: ReturnType<typeof sql>[] = []
    if (filter?.namespaceId !== undefined) where.push(sql`${w.namespaceId} = ${filter.namespaceId}`)
    if (filter?.ownerUserId === null) where.push(sql`${w.ownerUserId} is null`)
    else if (filter?.ownerUserId !== undefined) where.push(sql`${w.ownerUserId} = ${filter.ownerUserId}`)
    const rows = await this.db.all(
      sql`select ${w.id} as id, ${w.url} as url, ${w.secret} as secret, ${w.boundTargetJson} as bound_target_json,
                ${w.maxAttempts} as max_attempts, ${w.enabled} as enabled, ${w.status} as status,
                ${w.createdAt} as created_at, ${w.updatedAt} as updated_at,
                ${w.namespaceId} as namespace_id, ${w.ownerUserId} as owner_user_id
          from ${w}
          ${where.length ? sql`where ${andAll(where)}` : sql``}
          order by ${w.createdAt}, ${w.id}`,
    )
    return rows.map((row) => this.rowToWebhook(row))
  }

  async createWebhook(input: {
    url: string
    secret?: string | null
    binding: WebhookBinding
    maxAttempts?: number
    enabled?: boolean
    namespaceId?: string
    ownerUserId?: string | null
  }): Promise<WebhookRecord> {
    const binding = requireBinding(input.binding)
    const w = this.schema.webhooks
    const id = newId('whk')
    const at = nowIso()
    const enabled = input.enabled ?? true
    const maxAttempts = Math.max(1, Math.trunc(input.maxAttempts ?? 5))
    const namespaceId = input.namespaceId ?? 'default'
    const ownerUserId = input.ownerUserId ?? null
    await this.db.run(
      sql`insert into ${w} (${bare(w.id)}, ${bare(w.url)}, ${bare(w.secret)}, ${bare(w.boundTargetJson)}, ${bare(w.maxAttempts)}, ${bare(w.enabled)}, ${bare(w.status)}, ${bare(w.createdAt)}, ${bare(w.updatedAt)}, ${bare(w.namespaceId)}, ${bare(w.ownerUserId)})
          values (${id}, ${input.url}, ${input.secret ?? null}, ${encodeJsonColumn(binding)}, ${maxAttempts},
                  ${enabled}, ${'active'}, ${at}, ${at}, ${namespaceId}, ${ownerUserId})`,
    )
    return {
      id,
      url: input.url,
      secret: input.secret ?? null,
      binding,
      maxAttempts,
      enabled,
      status: 'active',
      createdAt: at,
      updatedAt: at,
      namespaceId,
      ownerUserId,
    }
  }

  async updateWebhook(
    id: string,
    patch: Partial<Pick<WebhookRecord, 'url' | 'secret' | 'binding' | 'maxAttempts' | 'enabled' | 'status'>>,
  ): Promise<WebhookRecord | null> {
    const existing = (await this.listWebhooks()).find((x) => x.id === id)
    if (!existing) return null
    const next: WebhookRecord = {
      ...existing,
      url: patch.url ?? existing.url,
      secret: patch.secret !== undefined ? patch.secret : existing.secret,
      binding: patch.binding ? requireBinding(patch.binding) : existing.binding,
      maxAttempts: patch.maxAttempts ?? existing.maxAttempts,
      enabled: patch.enabled ?? existing.enabled,
      status: patch.status ?? existing.status,
    }
    const w = this.schema.webhooks
    await this.db.run(
      sql`update ${w} set ${bare(w.url)} = ${next.url}, ${bare(w.secret)} = ${next.secret},
              ${bare(w.boundTargetJson)} = ${encodeJsonColumn(next.binding)}, ${bare(w.maxAttempts)} = ${next.maxAttempts},
              ${bare(w.enabled)} = ${next.enabled}, ${bare(w.status)} = ${next.status}, ${bare(w.updatedAt)} = ${nowIso()}
          where ${w.id} = ${id}`,
    )
    return next
  }

  async deleteWebhook(id: string): Promise<boolean> {
    const w = this.schema.webhooks
    const res = await this.db.run(sql`delete from ${w} where ${w.id} = ${id}`)
    return res.changes > 0
  }

  async recordDelivery(input: {
    webhookId: string
    messageId?: string | null
    attempt: number
    statusCode?: number | null
    status: DeliveryRecord['status']
    error?: string | null
    durationMs?: number | null
  }): Promise<void> {
    const d = this.schema.webhookDeliveries
    await this.db.run(
      sql`insert into ${d} (${bare(d.id)}, ${bare(d.webhookId)}, ${bare(d.messageId)}, ${bare(d.attempt)}, ${bare(d.statusCode)}, ${bare(d.status)}, ${bare(d.error)}, ${bare(d.durationMs)}, ${bare(d.createdAt)})
          values (${newId('dlv')}, ${input.webhookId}, ${input.messageId ?? null}, ${input.attempt},
                  ${input.statusCode ?? null}, ${input.status}, ${input.error ?? null},
                  ${input.durationMs ?? null}, ${nowIso()})`,
    )
  }

  async listDeliveries(webhookId: string, limit = 50): Promise<DeliveryRecord[]> {
    const d = this.schema.webhookDeliveries
    const rows = await this.db.all(
      sql`select ${d.id} as id, ${d.webhookId} as webhook_id, ${d.messageId} as message_id, ${d.attempt} as attempt,
                ${d.statusCode} as status_code, ${d.status} as status, ${d.error} as error,
                ${d.durationMs} as duration_ms, ${d.createdAt} as created_at
          from ${d} where ${d.webhookId} = ${webhookId}
          order by ${d.createdAt} desc, ${d.id} desc limit ${intLit(Math.max(1, limit))}`,
    )
    return rows.map((row) => ({
      id: toStr(row.id),
      webhookId: toStr(row.webhook_id),
      messageId: toStrOrNull(row.message_id),
      attempt: toInt(row.attempt),
      statusCode: row.status_code === null || row.status_code === undefined ? null : toInt(row.status_code),
      status: row.status === 'ok' ? 'ok' : row.status === 'pending' ? 'pending' : 'failed',
      error: toStrOrNull(row.error),
      durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : toInt(row.duration_ms),
      createdAt: toStr(row.created_at),
    }))
  }

  private rowToWebhook(row: Record<string, unknown>): WebhookRecord {
    const parsed = parseBinding(parseJsonColumn(row.bound_target_json))
    if (!parsed) {
      this.logger?.warn('webhook has an unrecognised binding, treated as inactive', { id: toStr(row.id) })
    }
    return {
      id: toStr(row.id),
      url: toStr(row.url),
      secret: toStrOrNull(row.secret),
      namespaceId: toStr(row.namespace_id) || 'default',
      ownerUserId: toStrOrNull(row.owner_user_id),
      binding: parsed ?? { kind: 'anonymous' },
      maxAttempts: toInt(row.max_attempts, 5),
      enabled: toBool(row.enabled),
      status: toStr(row.status, 'active'),
      createdAt: toStr(row.created_at),
      updatedAt: toStr(row.updated_at),
    }
  }
}
