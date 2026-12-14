// Visibility rules + per-user filter engine — pure, no storage, no clock.
// Semantics (PROJECT_NOTES → Visibility Rules / Per-User Filters):
//  * Condition groups: ALL (AND) / ANY (OR); same shape for rules and filters.
//  * Header field names match case-insensitively; string value ops
//    (contains/not_contains/equals/starts_with/ends_with) are case-insensitive
//    for every field. matches_regex uses the pattern exactly as authored.
//  * Invalid regex: never throws — treated as non-match (the rule can only
//    ever deny-nothing) and logged once per bad pattern.
//  * Deny wins over allow regardless of rule order or specificity.
//  * No matching rule → visible to admins only (enforced by isVisibleTo via
//    viewer.isAdmin; visibilityFor reports target-level truth only).
//  * Filters run after visibility, in user-defined `order`, all matching
//    filters run until one with `stop` matches (Gmail-style).
import type {
  Condition, ConditionGroup, ConditionField, FilterAction, MessageFilter, RuleTarget, VisibilityRule,
} from '@mailcollect/shared'
import { FilterAction as FilterActionSchema } from '@mailcollect/shared'
import type { ParsedEmail, RulesEngine } from '../contracts.js'
import type { CoreLogger } from './eventbus.js'

const consoleLogger: CoreLogger = {
  warn: (obj, msg) => console.warn(msg ?? '[rules]', obj),
}

// ---------------------------------------------------------------------------
// regex compile (per-instance cache; invalid pattern === guaranteed non-match)
// ---------------------------------------------------------------------------
const INVALID = Symbol('invalid-regex')
type CompiledPattern = RegExp | typeof INVALID

export function compilePattern(pattern: string, logger: CoreLogger = consoleLogger): RegExp | null {
  let entry: CompiledPattern
  try {
    entry = new RegExp(pattern)
  } catch (err) {
    logger.warn({ pattern, err: err instanceof Error ? err.message : String(err) },
      'matches_regex condition has an invalid pattern; treating as non-match')
    return null
  }
  // Never let a cached global/sticky regex carry lastIndex state across tests.
  entry.lastIndex = 0
  return entry
}

// ---------------------------------------------------------------------------
// field extraction
// ---------------------------------------------------------------------------
function findHeader(headers: Record<string, string>, name: string): string | undefined {
  const want = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === want) return headers[key]
  }
  return undefined
}

/** Values a condition quantifies over. Missing header / empty list => []. */
export function fieldValues(field: ConditionField, email: ParsedEmail): string[] {
  switch (field.kind) {
    case 'from': return [email.from]
    case 'to': return email.to
    case 'cc': return email.cc
    case 'bcc': return email.bcc
    case 'subject': return [email.subject]
    case 'body': return [email.body]
    case 'header': {
      const v = findHeader(email.headers, field.name)
      return v === undefined ? [] : [v]
    }
  }
}

// ---------------------------------------------------------------------------
// condition / group evaluation
// ---------------------------------------------------------------------------
export function matchesCondition(condition: Condition, email: ParsedEmail, logger: CoreLogger = consoleLogger): boolean {
  const values = fieldValues(condition.field, email)
  const needle = condition.value
  const lower = needle.toLowerCase()
  switch (condition.op) {
    case 'contains': return values.some((v) => v.toLowerCase().includes(lower))
    case 'not_contains': return !values.some((v) => v.toLowerCase().includes(lower))
    case 'equals': return values.some((v) => v.toLowerCase() === lower)
    case 'starts_with': return values.some((v) => v.toLowerCase().startsWith(lower))
    case 'ends_with': return values.some((v) => v.toLowerCase().endsWith(lower))
    case 'matches_regex': {
      const re = compilePattern(needle, logger)
      if (!re) return false
      return values.some((v) => re.test(v))
    }
  }
}

/**
 * Empty `conditions` (invalid per schema, defensive here) is treated as a
 * non-match for ANY and a match for ALL only when the group is explicitly a
 * no-condition group; the schema forbids it so the ONLY practical use of an
 * "always true" group is `matches_regex: '.*'` (see bootstrap rule).
 */
export function matchesGroup(group: ConditionGroup, email: ParsedEmail, logger: CoreLogger = consoleLogger): boolean {
  if (group.conditions.length === 0) return false
  if (group.logic === 'ALL') {
    return group.conditions.every((c) => matchesCondition(c, email, logger))
  }
  return group.conditions.some((c) => matchesCondition(c, email, logger))
}

// ---------------------------------------------------------------------------
// target resolution
// ---------------------------------------------------------------------------
export type GroupMembershipResolver = (groupId: string) => readonly string[]

const noMembers: GroupMembershipResolver = () => []

/** User ids a target expands to (anonymous expands to none — tracked separately). */
export function targetUserIds(target: RuleTarget, resolve: GroupMembershipResolver = noMembers): string[] {
  switch (target.kind) {
    case 'anonymous': return []
    case 'user': return [target.userId]
    case 'group': return [...resolve(target.groupId)]
  }
}

export function targetsEntity(target: RuleTarget, viewer: Viewer, resolve: GroupMembershipResolver = noMembers): boolean {
  if (target.kind === 'anonymous') return viewer.kind === 'anonymous'
  if (viewer.kind !== 'user') return false
  if (target.kind === 'user') return target.userId === viewer.userId
  if (viewer.groupIds?.includes(target.groupId)) return true
  return resolve(target.groupId).includes(viewer.userId)
}

// ---------------------------------------------------------------------------
// viewer-level decision (what MessageStore.visibleTo / list queries need)
// ---------------------------------------------------------------------------
export type Viewer =
  | { kind: 'anonymous' }
  | { kind: 'user'; userId: string; isAdmin?: boolean; groupIds?: readonly string[] }

/**
 * Full decision including the no-rule default:
 *  1. any enabled matching DENY rule targeting the viewer => hidden (deny wins)
 *  2. any enabled matching ALLOW rule targeting the viewer => visible
 *  3. no matching rule targets the viewer: admins see everything that was not
 *     explicitly denied to them; everyone else (incl. anonymous) is hidden.
 */
export function isVisibleTo(
  email: ParsedEmail,
  rules: VisibilityRule[],
  viewer: Viewer,
  opts: { logger?: CoreLogger; resolveGroupMembers?: GroupMembershipResolver } = {},
): boolean {
  const logger = opts.logger ?? consoleLogger
  const resolve = opts.resolveGroupMembers ?? noMembers
  let allowed = false
  for (const rule of rules) {
    if (!rule.enabled) continue
    if (!matchesGroup(rule.match, email, logger)) continue
    if (!rule.targets.some((t) => targetsEntity(t, viewer, resolve))) continue
    if (rule.kind === 'deny') return false // deny wins regardless of order/specificity
    allowed = true
  }
  if (allowed) return true
  return viewer.kind === 'user' && viewer.isAdmin === true
}

// ---------------------------------------------------------------------------
// per-user filters
// ---------------------------------------------------------------------------
export interface FilterPlan {
  appliedFilterIds: string[]
  actions: FilterAction[]
  stoppedAfterFilterId: string | null
}

/**
 * Filters run in user-defined `order` (ascending; ties broken by id for
 * determinism). Every matching filter contributes its actions until one with
 * `stop: true` matches — then evaluation halts (Gmail-style).
 */
export function planFilters(
  filters: MessageFilter[],
  email: ParsedEmail,
  logger: CoreLogger = consoleLogger,
): FilterPlan {
  const sorted = [...filters].sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id))
  const plan: FilterPlan = { appliedFilterIds: [], actions: [], stoppedAfterFilterId: null }
  for (const filter of sorted) {
    if (!matchesGroup(filter.match, email, logger)) continue
    plan.appliedFilterIds.push(filter.id)
    plan.actions.push(...filter.actions)
    if (filter.stop) {
      plan.stoppedAfterFilterId = filter.id
      break
    }
  }
  return plan
}

export interface FilterEffect {
  read?: boolean
  starred?: boolean
  deleted?: boolean
  /** When present, replaces the user's folder assignment (union of all moveTo targets). */
  folderIds?: string[]
}

/** Fold a (possibly multi-filter) action list into one state mutation. */
export function computeFilterEffect(actions: FilterAction[]): FilterEffect {
  const effect: FilterEffect = {}
  const folders = new Set<string>()
  let hasMove = false
  for (const action of actions) {
    switch (action.type) {
      case 'markRead': effect.read = true; break
      case 'star': effect.starred = true; break
      case 'delete': effect.deleted = true; break
      case 'moveTo': hasMove = true; for (const id of action.folderIds) folders.add(id); break
    }
  }
  if (hasMove) effect.folderIds = [...folders]
  return effect
}

// ---------------------------------------------------------------------------
// bootstrap rule (zero-config seed + first-login modal flip)
// ---------------------------------------------------------------------------
export const BOOTSTRAP_ANONYMOUS_RULE_ID = 'bootstrap-allow-all-to-anonymous'

const matchEverything: ConditionGroup = {
  logic: 'ALL',
  // Schema requires >=1 condition; `.*` on subject is the always-true sentinel.
  conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: '.*' }],
}

/** Fresh-install seed: every incoming message is visible to anonymous. */
export function seedAnonymousAllowRule(id: string = BOOTSTRAP_ANONYMOUS_RULE_ID): VisibilityRule {
  return { id, kind: 'allow', targets: [{ kind: 'anonymous' }], match: matchEverything, enabled: true }
}

/** First-login modal "Restrict": flip the seed into an explicit deny-all for anonymous. */
export function restrictAnonymousSeedRule(rule: VisibilityRule = seedAnonymousAllowRule()): VisibilityRule {
  return { ...rule, kind: 'deny' }
}

/** Alternate modal mechanism: simply disable the seed rule (no-rule default then hides from anonymous). */
export function disableRule(rule: VisibilityRule): VisibilityRule {
  return { ...rule, enabled: false }
}

// ---------------------------------------------------------------------------
// engine facade implementing the frozen contracts.RulesEngine interface
// ---------------------------------------------------------------------------
export interface RulesEngineOptions {
  logger?: CoreLogger
  resolveGroupMembers?: GroupMembershipResolver
  /**
   * Execution sink for applyFilterActions. The interface comment says actions
   * are "executed by the caller via MessageStore" — the caller supplies that
   * sink at construction; applyFilterActions validates and routes them.
   */
  onFilterActions?: (actions: FilterAction[]) => void | Promise<void>
}

export class DefaultRulesEngine implements RulesEngine {
  private readonly logger: CoreLogger
  private readonly resolve: GroupMembershipResolver
  private readonly onFilterActions?: (actions: FilterAction[]) => void | Promise<void>
  private pendingEffect: FilterEffect = {}

  constructor(options: RulesEngineOptions = {}) {
    this.logger = options.logger ?? consoleLogger
    this.resolve = options.resolveGroupMembers ?? noMembers
    this.onFilterActions = options.onFilterActions
  }

  matches(group: ConditionGroup, email: ParsedEmail): boolean {
    return matchesGroup(group, email, this.logger)
  }

  /**
   * Target-level truth for anonymous and every user referenced by ANY rule
   * (user targets directly, group targets via the membership resolver).
   * A user matched by no rule is NOT included — the caller's no-rule default
   * ("admins only") is enforced via isVisibleTo, not by inventing user ids here.
   */
  visibilityFor(message: ParsedEmail, rules: VisibilityRule[]): {
    anonymous: boolean; users: Record<string, boolean>
  } {
    let anonAllow = false
    let anonDeny = false
    const allow = new Set<string>()
    const deny = new Set<string>()
    const referenced = new Set<string>()
    for (const rule of rules) {
      if (!rule.enabled) continue
      if (!this.matches(rule.match, message)) continue
      for (const target of rule.targets) {
        if (target.kind === 'anonymous') {
          if (rule.kind === 'allow') anonAllow = true
          else anonDeny = true
          continue
        }
        const ids = targetUserIds(target, this.resolve)
        for (const id of ids) {
          referenced.add(id)
          if (rule.kind === 'allow') allow.add(id)
          else deny.add(id)
        }
      }
    }
    const users: Record<string, boolean> = {}
    for (const id of referenced) users[id] = allow.has(id) && !deny.has(id) // deny wins
    return { anonymous: anonAllow && !anonDeny, users }
  }

  /**
   * Validates the action list (shared FilterAction schema — junk actions throw
   * before reaching storage) and routes it to the caller-provided MessageStore
   * sink when one was configured. The folded effect is also retrievable via
   * lastEffect() for callers that prefer to apply it themselves.
   */
  applyFilterActions(actions: FilterAction[]): void {
    const validated = FilterActionSchema.array().min(1).parse(actions)
    this.pendingEffect = computeFilterEffect(validated)
    const sink = this.onFilterActions
    if (!sink) return
    try {
      const r = sink(validated)
      if (r instanceof Promise) {
        r.catch((err: unknown) => {
          this.logger.warn({ err: err instanceof Error ? err.message : String(err) },
            'filter action sink rejected')
        })
      }
    } catch (err) {
      this.logger.warn({ err: err instanceof Error ? err.message : String(err) },
        'filter action sink threw')
    }
  }

  /** Effect of the most recent applyFilterActions call (pure fold of validated actions). */
  lastEffect(): FilterEffect {
    return this.pendingEffect
  }

  /** Engine-level convenience covering the admin-only no-rule default. */
  isVisible(email: ParsedEmail, rules: VisibilityRule[], viewer: Viewer): boolean {
    return isVisibleTo(email, rules, viewer, { logger: this.logger, resolveGroupMembers: this.resolve })
  }

  planFilters(filters: MessageFilter[], email: ParsedEmail): FilterPlan {
    return planFilters(filters, email, this.logger)
  }

  /** Combined pipeline: visibility first (filters only act on visible messages). */
  processFiltersFor(email: ParsedEmail, rules: VisibilityRule[], viewer: Viewer, filters: MessageFilter[]): {
    visible: boolean; plan: FilterPlan; effect: FilterEffect
  } {
    const visible = this.isVisible(email, rules, viewer)
    if (!visible) {
      return { visible, plan: { appliedFilterIds: [], actions: [], stoppedAfterFilterId: null }, effect: {} }
    }
    const plan = this.planFilters(filters, email)
    return { visible, plan, effect: computeFilterEffect(plan.actions) }
  }
}

export function createRulesEngine(options: RulesEngineOptions = {}): DefaultRulesEngine {
  return new DefaultRulesEngine(options)
}
