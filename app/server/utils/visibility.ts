// Visibility-rule + per-user filter engine, mirroring backend core semantics:
// deny wins over allow; rules evaluated at query time; no-match defaults to
// admins-only; per-user filters run in order with the stop flag.
import type { Condition, ConditionGroup, VisibilityRule } from '@mailcollect/shared'
import type { StoredMessage, UserRecord } from './seed'
import { db, stateFor } from './store'

function headerValue(msg: StoredMessage, name: string): string {
  const h = msg.headers.find(x => x.name.toLowerCase() === name.toLowerCase())
  return h ? h.value : ''
}

function haystacks(msg: StoredMessage, cond: Condition): string[] {
  switch (cond.field.kind) {
    case 'from': return [msg.from]
    case 'to': return msg.to
    case 'cc': return msg.cc
    case 'bcc': return msg.bcc
    case 'subject': return [msg.subject]
    case 'body': return [msg.textBody ?? '', msg.htmlBody ?? '']
    case 'header': return [headerValue(msg, cond.field.name)]
  }
}

function matchOne(value: string, cond: Condition): boolean {
  const v = cond.value
  switch (cond.op) {
    case 'contains': return value.toLowerCase().includes(v.toLowerCase())
    case 'not_contains': return !value.toLowerCase().includes(v.toLowerCase())
    case 'equals': return value.toLowerCase() === v.toLowerCase()
    case 'starts_with': return value.toLowerCase().startsWith(v.toLowerCase())
    case 'ends_with': return value.toLowerCase().endsWith(v.toLowerCase())
    case 'matches_regex':
      try { return new RegExp(v, 'i').test(value) }
      catch { return false }
  }
}

export function matchCondition(msg: StoredMessage, cond: Condition): boolean {
  return haystacks(msg, cond).some(h => matchOne(h, cond))
}

export function matchGroup(msg: StoredMessage, group: ConditionGroup): boolean {
  return group.logic === 'ALL'
    ? group.conditions.every(c => matchCondition(msg, c))
    : group.conditions.some(c => matchCondition(msg, c))
}

function ruleTargetsUser(rule: VisibilityRule, user: UserRecord): boolean {
  const d = db()
  return rule.targets.some(t => {
    if (t.kind === 'anonymous') return user.id === 'anonymous'
    if (t.kind === 'user') return t.userId === user.id
    const group = d.groups.find(g => g.id === t.groupId)
    return !!group && group.memberIds.includes(user.id)
  })
}

export function isVisibleTo(msg: StoredMessage, user: UserRecord): boolean {
  const d = db()
  if (user.role === 'admin') return true
  if (user.id === 'anonymous' && !d.settings.anonymousEnabled) return false
  let allowed = false
  for (const rule of d.rules) {
    if (!rule.enabled || !ruleTargetsUser(rule, user)) continue
    if (!matchGroup(msg, rule.match)) continue
    if (rule.kind === 'deny') return false // deny wins, unconditionally
    allowed = true
  }
  return allowed // no matching allow => admins only
}

export function listVisibleMessages(user: UserRecord): StoredMessage[] {
  return db().messages.filter(m => isVisibleTo(m, user))
}

/**
 * Apply this user's filters to one message.
 * Returns the number of filters that fired (0 = none). integ-fix2 L1: the
 * count feeds the canonical POST /filters/run payload (backend shape).
 */
export function applyFiltersForUser(msg: StoredMessage, userId: string): number {
  const d = db()
  if (userId === 'anonymous') return 0
  const user = d.users.find(u => u.id === userId)
  if (!user) return 0
  if (!isVisibleTo(msg, user)) return 0
  const mine = d.filters.filter(f => f.userId === userId).sort((a, b) => a.order - b.order)
  let fired = 0
  for (const f of mine) {
    if (!matchGroup(msg, f.match)) continue
    fired += 1
    const st = stateFor(userId, msg.id)
    for (const action of f.actions) {
      if (action.type === 'markRead') st.read = true
      if (action.type === 'star') st.starred = true
      if (action.type === 'moveTo') {
        for (const fid of action.folderIds) {
          if (!st.folderIds.includes(fid)) st.folderIds.push(fid)
        }
      }
      if (action.type === 'delete') st.deleted = true
    }
    if (f.stop) break
  }
  return fired
}
