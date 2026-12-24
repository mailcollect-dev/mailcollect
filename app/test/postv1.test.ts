// Post-v1 UI helper tests: email diff, raw rule YAML/JSON round-trip, push helpers.
import { describe, expect, it } from 'vitest'
import { diffLines, diffStats, diffWords, normalizeText } from '../shared/utils/diff'
import { rawRuleBody, ruleFromRaw, ruleToRaw } from '../shared/utils/raw-rule'
import { buildSubscribeBody, normalizeCriteria, urlBase64ToUint8Array } from '../shared/utils/push'

describe('email diff helpers', () => {
  it('diffs lines with same/add/del ops and stats', () => {
    const ops = diffLines('hello\r\nworld\r\none', 'hello\nworld\none\ntwo')
    expect(ops.filter(o => o.type === 'add').map(o => o.text)).toEqual(['two'])
    expect(ops.filter(o => o.type === 'del')).toHaveLength(0)
    expect(diffStats(ops)).toEqual({ added: 1, removed: 0, same: 3 })
    const changed = diffLines('a\nb\nc', 'a\nB\nc')
    expect(diffStats(changed)).toMatchObject({ added: 1, removed: 1, same: 2 })
    expect(normalizeText('x\r\ny\rz')).toBe('x\ny\nz')
  })

  it('diffs words and handles empty sides', () => {
    const ops = diffWords('deploy finished ok', 'deploy failed ok')
    expect(ops.some(o => o.type === 'del' && o.text === 'finished')).toBe(true)
    expect(ops.some(o => o.type === 'add' && o.text === 'failed')).toBe(true)
    expect(diffLines('', 'only')).toEqual([{ type: 'add', text: 'only' }])
    expect(diffWords('same', 'same')).toEqual([{ type: 'same', text: 'same' }])
  })
})

describe('raw rule YAML/JSON helpers', () => {
  const rule = {
    kind: 'allow',
    targets: [{ kind: 'user', userId: 'usr_1' }],
    match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'invoice' }] },
    enabled: true,
  }

  it('round-trips a rule through YAML', () => {
    const yaml = ruleToRaw(rule)
    expect(yaml).toContain('kind: allow')
    const parsed = ruleFromRaw(yaml)
    expect(rawRuleBody(parsed)).toEqual(rule)
  })

  it('accepts JSON input and rejects malformed documents', () => {
    expect(rawRuleBody(ruleFromRaw(JSON.stringify(rule)))).toEqual(rule)
    expect(() => ruleFromRaw('- just a list')).toThrow(/mapping/)
    expect(() => ruleFromRaw('kind: [unclosed')).toThrow(/Invalid YAML/)
    expect(() => rawRuleBody({ kind: 'maybe', targets: [], match: {} })).toThrow(/allow/)
    expect(() => rawRuleBody({ kind: 'deny', targets: 'x', match: {} })).toThrow(/targets/)
    expect(() => rawRuleBody({ kind: 'deny', targets: [{}], match: {} })).toThrow(/kind/)
  })
})

describe('push helpers', () => {
  it('decodes base64url VAPID keys with padding', () => {
    const bytes = urlBase64ToUint8Array('AQIDBA')
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4])
    const urlSafe = urlBase64ToUint8Array('-_8')
    expect(Array.from(urlSafe)).toEqual([0xfb, 0xff])
  })

  it('normalizes criteria and builds subscription payloads', () => {
    expect(normalizeCriteria({ mode: 'all', subjectContains: 'x' })).toEqual({ mode: 'all' })
    expect(normalizeCriteria({ mode: 'criteria' })).toEqual({ mode: 'all' })
    expect(normalizeCriteria({ mode: 'criteria', fromContains: ' ci@ ', subjectContains: '' })).toEqual({ mode: 'criteria', fromContains: 'ci@' })
    const body = buildSubscribeBody(
      { endpoint: 'https://push.test/x', keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } },
      { mode: 'all' },
    )
    expect(body.criteria).toEqual({ mode: 'all' })
    expect(body.keys.p256dh).toHaveLength(20)
  })
})
