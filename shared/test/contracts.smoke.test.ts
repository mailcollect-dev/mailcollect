// Smoke tests for the shared contract layer (the package had none). Kept under
// test/ (not src/) so `tsc --noEmit` in shared/ — which includes only src —
// stays clean while vitest's default include still picks these up.
// Purpose: prove the zod schemas behave the way backend/cli/harness depend on,
// and pin the constants (ERROR_HTTP_STATUS, MAX_QUERY_CHARS, TokenScope) that
// other packages now reuse instead of re-spelling.
import { describe, expect, it } from 'vitest'
import {
  ERROR_CODES,
  AUTH_ERROR_CODES,
  ERROR_HTTP_STATUS,
  ErrorEnvelope,
  ListQuery,
  MAX_QUERY_CHARS,
  TokenScope,
  ApiTokenCreateRequest,
  Folder,
  FolderWithCount,
  FolderListResponse,
  FiltersRunResult,
  ConditionGroup,
  WebhookCreateRequest,
} from '../src/index.js'

describe('error contract', () => {
  it('ErrorEnvelope accepts a conforming body and rejects unknown codes', () => {
    const ok = ErrorEnvelope.safeParse({ error: { code: 'NOT_FOUND', message: 'gone' } })
    expect(ok.success).toBe(true)
    const bad = ErrorEnvelope.safeParse({ error: { code: 'OOPS', message: 'x' } })
    expect(bad.success).toBe(false)
  })

  it('ERROR_HTTP_STATUS covers every ERROR_CODES entry with the canonical mapping', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[code], `missing HTTP mapping for ${code}`).toBeGreaterThan(399)
    }
    // spot values pinned against the pre-extraction stub/app tables
    expect(ERROR_HTTP_STATUS.AUTH_REQUIRED).toBe(401)
    expect(ERROR_HTTP_STATUS.AUTH_TOKEN_EXPIRED).toBe(401)
    expect(ERROR_HTTP_STATUS.RULE_DENY).toBe(403)
    expect(ERROR_HTTP_STATUS.VALIDATION).toBe(422)
    expect(ERROR_HTTP_STATUS.UPSTREAM_UNAVAILABLE).toBe(502)
  })

  it('AUTH_ERROR_CODES is the auth subset the cli maps to exit 4', () => {
    for (const code of AUTH_ERROR_CODES) {
      expect(ERROR_CODES).toContain(code)
    }
    expect([...AUTH_ERROR_CODES]).toEqual(['AUTH_REQUIRED', 'AUTH_INVALID', 'AUTH_TOKEN_EXPIRED'])
  })
})

describe('list query contract', () => {
  it('applies the limit default and respects the MAX_QUERY_CHARS cap', () => {
    const parsed = ListQuery.safeParse({})
    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.limit).toBe(50)

    const ok = ListQuery.safeParse({ query: 'x'.repeat(MAX_QUERY_CHARS) })
    expect(ok.success).toBe(true)
    const tooLong = ListQuery.safeParse({ query: 'x'.repeat(MAX_QUERY_CHARS + 1) })
    expect(tooLong.success).toBe(false)
  })

  it('rejects out-of-range limits (the 422 the stub/backend return)', () => {
    expect(ListQuery.safeParse({ limit: 0 }).success).toBe(false)
    expect(ListQuery.safeParse({ limit: 201 }).success).toBe(false)
  })
})

describe('token scope contract', () => {
  it('TokenScope admits exactly user/admin; ApiTokenCreateRequest defaults to user', () => {
    expect(TokenScope.safeParse('user').success).toBe(true)
    expect(TokenScope.safeParse('admin').success).toBe(true)
    expect(TokenScope.safeParse('root').success).toBe(false)
    const parsed = ApiTokenCreateRequest.safeParse({})
    expect(parsed.success && parsed.data.scopes).toBe('user')
  })
})

describe('folder list envelope contract', () => {
  const folder = { id: 'f1', name: 'Inbox', system: true }
  it('accepts the real backend {items:[Folder & count]} shape', () => {
    const parsed = FolderListResponse.safeParse({ items: [{ ...folder, count: 3 }] })
    expect(parsed.success).toBe(true)
    expect(FolderWithCount.safeParse({ ...folder }).success).toBe(true) // count optional
  })
  it('rejects a bare array and malformed members', () => {
    expect(FolderListResponse.safeParse([folder]).success).toBe(false)
    expect(FolderListResponse.safeParse({ items: [{ ...folder, name: '' }] }).success).toBe(false)
    expect(Folder.shape.name && Folder.safeParse(folder).success).toBe(true)
  })
})

describe('misc canonical shapes', () => {
  it('FiltersRunResult is the integ-fix2 trio, non-negative ints only', () => {
    const ok = FiltersRunResult.safeParse({ messagesProcessed: 2, messagesChanged: 1, filtersApplied: 1 })
    expect(ok.success).toBe(true)
    expect(FiltersRunResult.safeParse({ messagesProcessed: -1, messagesChanged: 0, filtersApplied: 0 }).success).toBe(false)
    expect(FiltersRunResult.safeParse({ applied: 3 }).success).toBe(false)
  })

  it('ConditionGroup requires 1..20 conditions with ALL/ANY logic', () => {
    const c = { field: { kind: 'subject' }, op: 'contains', value: 'x' }
    expect(ConditionGroup.safeParse({ logic: 'ANY', conditions: [] }).success).toBe(false)
    expect(ConditionGroup.safeParse({ logic: 'ANY', conditions: [c] }).success).toBe(true)
    expect(ConditionGroup.safeParse({ logic: 'SOME', conditions: [c] }).success).toBe(false)
  })

  it('WebhookCreateRequest only admits http(s) target URLs', () => {
    const base = { boundTarget: { kind: 'anonymous' as const } }
    expect(WebhookCreateRequest.safeParse({ ...base, url: 'https://hook.test/x' }).success).toBe(true)
    const parsed = WebhookCreateRequest.safeParse({ ...base, url: 'ftp://hook.test/x' })
    expect(parsed.success).toBe(false)
  })
})
