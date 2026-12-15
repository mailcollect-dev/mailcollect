// Compiles shared ConditionGroup expressions (visibility rules AND per-user filters)
// into dialect-neutral SQL. Visibility is therefore evaluated at query time
// (PROJECT_NOTES: "Rule Evaluation Timing").
//
// A condition whose operator/field cannot be compiled (bad regex, unknown field) becomes
// a constant FALSE rather than being dropped, so ALL/ANY group logic stays sound.
import { sql, type Column, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { Condition, ConditionField, ConditionGroup } from '@mailcollect/shared'
import type { MessagesCols, MessageSearchCols } from './schema/types.js'
import { andAll, applyOp, orAny, type Fragments } from './sql-dialect.js'

export interface ConditionCtx {
  messages: MessagesCols
  search: MessageSearchCols
  f: Fragments
  warn?: (msg: string, meta?: Record<string, unknown>) => void
}

/** Compile a single field/op/value triple against the `messages` + `message_search` tables. */
export function conditionSql(ctx: ConditionCtx, cond: Condition): SQL {
  const { f } = ctx
  const value = cond.value ?? ''

  const forText = (expr: SQLWrapper): SQL => {
    if (cond.op === 'matches_regex' && !isValidRegex(value)) {
      ctx.warn?.('skipping condition with invalid regex', { field: cond.field.kind, value })
      return f.falseLit
    }
    return applyOp(f, expr, cond.op, value)
  }

  const forArray = (column: Column): SQL => {
    const inner = forText(sql`el.value`)
    return sql`(${f.arrayGuard(column)} and exists (select 1 from ${f.arraySource(column, 'el')} where ${inner}))`
  }

  const forHeader = (name: string): SQL => {
    const headers = ctx.search.headersJson
    const inner = forText(sql`h.value`)
    return sql`(${f.objectGuard(headers)} and exists (select 1 from ${f.objectSource(headers, 'h')} where lower(h.key) = lower(${name}) and ${inner}))`
  }

  const field: ConditionField = cond.field
  switch (field.kind) {
    case 'from':
      return forText(ctx.messages.fromAddr)
    case 'to':
      return forArray(ctx.messages.toJson)
    case 'cc':
      return forArray(ctx.messages.ccJson)
    case 'bcc':
      return forArray(ctx.messages.bccJson)
    case 'subject':
      return forText(ctx.messages.subject)
    case 'body':
      return forText(f.coalesceEmpty(ctx.search.bodyText))
    case 'header':
      return forHeader(field.name)
    default: {
      const _exhaustive: never = field
      return _exhaustive
    }
  }
}

/** ALL/ANY over conditions; an empty group is treated as "no condition" -> never matches. */
export function conditionGroupSql(ctx: ConditionCtx, group: ConditionGroup): SQL {
  if (!group || !Array.isArray(group.conditions) || group.conditions.length === 0) return f0(ctx)
  const parts = group.conditions.map((c) => conditionSql(ctx, c))
  return group.logic === 'ANY' ? orAny(parts) : andAll(parts)
}

function f0(ctx: ConditionCtx): SQL {
  return ctx.f.falseLit
}

const regexCache = new Map<string, boolean>()
export function isValidRegex(pattern: string): boolean {
  const cached = regexCache.get(pattern)
  if (cached !== undefined) return cached
  let ok = true
  try {
    new RegExp(pattern)
  } catch {
    ok = false
  }
  regexCache.set(pattern, ok)
  return ok
}
