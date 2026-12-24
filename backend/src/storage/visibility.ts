// Query-time visibility resolution.
//
// Rules are read per query (they change rarely and are tiny), then compiled into one SQL
// predicate so list/search stay index-friendly and never need a re-index pass when an
// admin edits a rule (PROJECT_NOTES: visibility is evaluated at query time).
//
// Semantics (PROJECT_NOTES: Visibility Rules):
//   - deny wins over allow, regardless of rule order or specificity
//   - with no matching allow rule a message is visible to admins only
//   - the bootstrap seed rule (`allow all -> anonymous`) covers the zero-config case
import { sql, type SQL } from 'drizzle-orm'
import { ConditionGroup, type RuleTarget, type VisibilityRule } from '@mailcollect/shared'
import { conditionGroupSql, type ConditionCtx } from './conditions.js'
import type { QuerySchema } from './schema/types.js'
import { andAll, orAny } from './sql-dialect.js'
import type { Db, Logger, Row } from './db.js'
import { ANONYMOUS_USER_ID } from './constants.js'

export interface StoredRule {
  id: string
  kind: 'allow' | 'deny'
  enabled: boolean
  isSeed: boolean
  targets: RuleTarget[]
  match: ConditionGroup
}

export interface ResolvedVisibility {
  userId: string
  isAdmin: boolean
  deny: ConditionGroup[]
  allow: ConditionGroup[]
}

/** jsonb comes back parsed from node-postgres, as text from node:sqlite. */
export function parseJsonColumn(value: unknown): unknown {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown
    } catch {
      return undefined
    }
  }
  return value
}

export function encodeJsonColumn(value: unknown): string {
  return JSON.stringify(value ?? null)
}

function toRule(row: Row, warn?: Logger['warn']): StoredRule | null {
  const targets = parseJsonColumn(row.targets_json)
  const match = parseJsonColumn(row.match_json)
  const parsedMatch = ConditionGroup.safeParse(match)
  if (!Array.isArray(targets) || !parsedMatch.success) {
    warn?.('ignoring malformed visibility rule', { id: String(row.id) })
    return null
  }
  const kind = row.kind === 'deny' ? 'deny' : 'allow'
  return {
    id: String(row.id),
    kind,
    enabled: row.enabled === true || row.enabled === 1,
    isSeed: row.is_seed === true || row.is_seed === 1,
    targets: targets as RuleTarget[],
    match: parsedMatch.data,
  }
}

export function targetsIdentity(targets: RuleTarget[], userId: string, groupIds: string[]): boolean {
  return targets.some((t) => {
    if (t.kind === 'user') return t.userId === userId
    if (t.kind === 'anonymous') return userId === ANONYMOUS_USER_ID
    if (t.kind === 'group') return groupIds.includes(t.groupId)
    return false
  })
}

/** Enabled rules that address this identity (anonymous, direct user, or membership). */
export async function resolveVisibility(
  db: Db,
  schema: QuerySchema,
  userId: string,
  logger?: Logger,
  namespaceId = 'default',
): Promise<ResolvedVisibility> {
  const userRow = await db.get(
    sql`select ${schema.users.id} as id, ${schema.users.role} as role, ${schema.users.enabled} as enabled
        from ${schema.users} where ${schema.users.id} = ${userId}`,
  )
  const isAdmin = userRow !== undefined && userRow.role === 'admin' && isEnabled(userRow.enabled)

  const groupRows = await db.all(
    sql`select ${schema.groupMembers.groupId} as group_id from ${schema.groupMembers}
        where ${schema.groupMembers.userId} = ${userId}`,
  )
  const groupIds = groupRows.map((r) => String(r.group_id))

  const ruleRows = await db.all(
    sql`select ${schema.visibilityRules.id} as id, ${schema.visibilityRules.kind} as kind,
              ${schema.visibilityRules.targetsJson} as targets_json,
              ${schema.visibilityRules.matchJson} as match_json,
              ${schema.visibilityRules.enabled} as enabled,
              ${schema.visibilityRules.isSeed} as is_seed
      from ${schema.visibilityRules}
      where ${schema.visibilityRules.enabled} = ${db.f.trueLit}
        and ${schema.visibilityRules.namespaceId} = ${namespaceId}`,
  )

  const deny: ConditionGroup[] = []
  const allow: ConditionGroup[] = []
  for (const row of ruleRows) {
    const rule = toRule(row, logger?.warn)
    if (!rule) continue
    if (!targetsIdentity(rule.targets, userId, groupIds)) continue
    if (rule.kind === 'deny') deny.push(rule.match)
    else allow.push(rule.match)
  }
  return { userId, isAdmin, deny, allow }
}

export function visibilityPredicate(ctx: ConditionCtx, vis: ResolvedVisibility): SQL {
  const parts: SQL[] = []
  if (vis.deny.length > 0) {
    parts.push(sql`not (${orAny(vis.deny.map((g) => conditionGroupSql(ctx, g)))})`)
  }
  if (!vis.isAdmin) {
    // No matching allow rule -> admins only.
    parts.push(orAny(vis.allow.map((g) => conditionGroupSql(ctx, g))))
  }
  return andAll(parts)
}

export function isEnabled(value: unknown): boolean {
  return value === true || value === 1
}

/** Row -> shared VisibilityRule shape for admin surfaces. */
export function ruleFromRow(row: Row, warn?: Logger['warn']): VisibilityRule | null {
  const rule = toRule(row, warn)
  if (!rule) return null
  return { id: rule.id, kind: rule.kind, targets: rule.targets, match: rule.match, enabled: rule.enabled }
}
