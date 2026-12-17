// Unit tests for the search query builders (parity item 7).
// Root cause of the multi-word bug: FTS5 treats lowercase `and` as a TERM, so
// the old `"a"* and "b"*` expression matched nothing for any multi-word query.
import { describe, expect, it } from 'vitest'
import { buildFtsMatch, buildTsQuery, searchTokens } from '../search-text.js'

describe('searchTokens', () => {
  it('splits on whitespace, keeps quoted runs as one phrase token', () => {
    expect(searchTokens('report 2')).toEqual(['report', '2'])
    expect(searchTokens('"report 2"')).toEqual(['report 2'])
    expect(searchTokens('stripe.com login'))
      .toEqual(['stripe.com', 'login'])
    expect(searchTokens('   ')).toEqual([])
  })
  it('caps at MAX_TERMS tokens', () => {
    expect(searchTokens(Array.from({ length: 30 }, (_, i) => `w${i}`).join(' '))).toHaveLength(12)
  })
})

describe('buildFtsMatch', () => {
  it('ANDs uppercase (lowercase would be parsed as a search term)', () => {
    const expr = buildFtsMatch('report 2')
    expect(expr).toBe('"report"* AND "2"*')
    expect(expr).not.toMatch(/\band\b/)
  })
  it('keeps quoted phrases as one phrase', () => {
    expect(buildFtsMatch('"report 2"')).toBe('"report 2"*')
  })
  it('neutralises FTS special characters inside tokens', () => {
    expect(buildFtsMatch('report -2 (draft)')).toBe('"report"* AND "-2"* AND "(draft)"*')
    // quotes act as phrase delimiters: `a"b"` lexes as two tokens
    expect(buildFtsMatch('a"b"')).toBe('"a"* AND "b"*')
    expect(buildFtsMatch('a"b')).toBe('"a"* AND "b"*')
  })
  it('empty and punctuation-only queries yield the empty expression', () => {
    expect(buildFtsMatch('')).toBe('')
    expect(buildFtsMatch('   ')).toBe('')
    expect(buildFtsMatch('...')).toBe('')
  })
})

describe('buildTsQuery', () => {
  it('ANDs prefix lexemes for bare tokens', () => {
    expect(buildTsQuery('report 2')).toBe("'report':* & '2':*")
  })
  it('keeps quoted phrases with <-> adjacency and a trailing prefix', () => {
    expect(buildTsQuery('"report 2"')).toBe("'report' <-> '2':*")
  })
  it('mirrors the FTS tokenizer for punctuation inside a token', () => {
    expect(buildTsQuery('stripe.com')).toBe("'stripe' <-> 'com':*")
  })
  it('drops tokens that vanish under tokenization', () => {
    expect(buildTsQuery('report ...')).toBe("'report':*")
    expect(buildTsQuery('!!!')).toBe('')
  })
})
