// ConditionGroupBuilder serialization — pure, unit-tested in
// app/test/condition-builder.test.ts. Draft types are what the Vue component
// binds to; buildConditionGroup converts a draft to the exact zod shape from
// @mailcollect/shared and validates it.
import {
  ConditionGroup as ConditionGroupSchema,
  type ConditionField,
  type ConditionGroup,
  type ConditionOp,
} from '@mailcollect/shared'

export const FIELD_KINDS = ['from', 'to', 'cc', 'bcc', 'subject', 'body', 'header'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

export const FIELD_OPTIONS: ReadonlyArray<{ value: FieldKind; label: string }> = [
  { value: 'from', label: 'From' },
  { value: 'to', label: 'To' },
  { value: 'cc', label: 'Cc' },
  { value: 'bcc', label: 'Bcc' },
  { value: 'subject', label: 'Subject' },
  { value: 'body', label: 'Body' },
  { value: 'header', label: 'Header' },
]

export const OP_OPTIONS: ReadonlyArray<{ value: ConditionOp; label: string }> = [
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'does not contain' },
  { value: 'equals', label: 'equals' },
  { value: 'starts_with', label: 'starts with' },
  { value: 'ends_with', label: 'ends with' },
  { value: 'matches_regex', label: 'matches regex' },
]

export interface DraftCondition {
  field: FieldKind
  headerName: string
  op: ConditionOp
  value: string
}

export interface DraftGroup {
  logic: 'ALL' | 'ANY'
  conditions: DraftCondition[]
}

export function emptyCondition(): DraftCondition {
  return { field: 'from', headerName: '', op: 'contains', value: '' }
}

export function emptyGroup(): DraftGroup {
  return { logic: 'ALL', conditions: [emptyCondition()] }
}

export function conditionFieldLabel(c: DraftCondition): string {
  return c.field === 'header' ? `Header: ${c.headerName || '(unnamed)'}` : c.field
}

/** Convert draft -> shared ConditionGroup payload (no validation). */
export function buildConditionPayload(group: DraftGroup): unknown {
  return {
    logic: group.logic,
    conditions: group.conditions.map(c => {
      const field: ConditionField =
        c.field === 'header' ? { kind: 'header', name: c.headerName } : { kind: c.field }
      return { field, op: c.op, value: c.value }
    }),
  }
}

export interface BuildResult {
  ok: boolean
  group?: ConditionGroup
  errors: string[]
}

/** Convert draft -> validated shared ConditionGroup (zod from @mailcollect/shared). */
export function buildConditionGroup(group: DraftGroup): BuildResult {
  const parsed = ConditionGroupSchema.safeParse(buildConditionPayload(group))
  if (parsed.success) return { ok: true, group: parsed.data, errors: [] }
  return {
    ok: false,
    errors: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`),
  }
}

/** Convert a shared ConditionGroup back into builder draft state. */
export function draftFromConditionGroup(group: ConditionGroup): DraftGroup {
  return {
    logic: group.logic,
    conditions: group.conditions.map(c => ({
      field: c.field.kind,
      headerName: c.field.kind === 'header' ? c.field.name : '',
      op: c.op,
      value: c.value,
    })),
  }
}

/** True when the group is a match-everything wildcard (seed bootstrap rules). */
export function isMatchAll(group: DraftGroup): boolean {
  return group.conditions.length === 1
    && group.conditions[0]!.op === 'contains'
    && group.conditions[0]!.value === ''
}

/** Human-readable one-liner for list views. */
export function describeGroup(group: DraftGroup): string {
  if (isMatchAll(group)) return 'matches all messages'
  if (!group.conditions.length) return 'matches all messages'
  const joiner = group.logic === 'ALL' ? ' AND ' : ' OR '
  return group.conditions
    .map(c => `${conditionFieldLabel(c)} ${c.op.replace(/_/g, ' ')} “${c.value}”`)
    .join(joiner)
}
