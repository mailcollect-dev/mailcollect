import { describe, expect, it } from 'vitest'
import { ConditionGroup } from '@mailcollect/shared'
import {
  buildConditionGroup, buildConditionPayload, describeGroup,
  draftFromConditionGroup, emptyGroup,
} from '../shared/utils/condition-builder'

describe('ConditionGroupBuilder serialization', () => {
  it('serializes a draft into the shared zod ConditionGroup shape', () => {
    const built = buildConditionGroup({
      logic: 'ANY',
      conditions: [
        { field: 'from', headerName: '', op: 'contains', value: 'stripe' },
        { field: 'header', headerName: 'X-Project-ID', op: 'equals', value: 'acme-web' },
      ],
    })
    expect(built.ok).toBe(true)
    const parsed = ConditionGroup.parse(built.group)
    expect(parsed.logic).toBe('ANY')
    expect(parsed.conditions[0].field).toEqual({ kind: 'from' })
    expect(parsed.conditions[1].field).toEqual({ kind: 'header', name: 'X-Project-ID' })
    expect(parsed.conditions[1].op).toBe('equals')
  })

  it('round-trips shared group -> draft -> shared group', () => {
    const original = ConditionGroup.parse({
      logic: 'ALL',
      conditions: [{ field: { kind: 'subject' }, op: 'matches_regex', value: 're: +urgent' }],
    })
    const draft = draftFromConditionGroup(original)
    expect(draft.conditions[0].field).toBe('subject')
    const rebuilt = buildConditionGroup(draft)
    expect(rebuilt.ok).toBe(true)
    expect(rebuilt.group).toEqual(original)
  })

  it('rejects empty condition lists', () => {
    const built = buildConditionGroup({ logic: 'ALL', conditions: [] })
    expect(built.ok).toBe(false)
    expect(built.errors.length).toBeGreaterThan(0)
  })

  it('rejects a header field without a header name', () => {
    const built = buildConditionGroup({
      logic: 'ANY',
      conditions: [{ field: 'header', headerName: '', op: 'contains', value: 'x' }],
    })
    expect(built.ok).toBe(false)
  })

  it('accepts all six operators', () => {
    for (const op of ['contains', 'not_contains', 'equals', 'starts_with', 'ends_with', 'matches_regex'] as const) {
      const built = buildConditionGroup({
        logic: 'ALL',
        conditions: [{ field: 'body', headerName: '', op, value: 'x' }],
      })
      expect(built.ok, op).toBe(true)
    }
  })

  it('buildConditionPayload is shape-only (no validation)', () => {
    const payload = buildConditionPayload(emptyGroup())
    expect(payload).toMatchObject({ logic: 'ALL' })
  })

  it('describes groups for list views', () => {
    const text = describeGroup({
      logic: 'ANY',
      conditions: [
        { field: 'from', headerName: '', op: 'contains', value: 'bot' },
        { field: 'header', headerName: 'X-Env', op: 'ends_with', value: 'dev' },
      ],
    })
    expect(text).toContain('from contains “bot”')
    expect(text).toContain(' OR ')
    expect(text).toContain('Header: X-Env ends with “dev”')
  })

  it('renders seed bootstrap wildcard as “matches all messages”', () => {
    const seedLike = draftFromConditionGroup({
      logic: 'ALL',
      conditions: [{ field: { kind: 'from' }, op: 'contains', value: '' }],
    })
    expect(describeGroup(seedLike)).toBe('matches all messages')
    // a real (non-empty) condition must NOT be treated as match-all
    const real = draftFromConditionGroup({
      logic: 'ALL',
      conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'acme.dev' }],
    })
    expect(describeGroup(real)).toContain('from contains “acme.dev”')
  })
})
