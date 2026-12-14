import { describe, expect, it, vi } from 'vitest'
import type { MessageFilter, VisibilityRule } from '@mailcollect/shared'
import type { ParsedEmail } from '../../contracts.js'
import {
  compilePattern, computeFilterEffect, createRulesEngine, disableRule, fieldValues,
  isVisibleTo, matchesCondition, matchesGroup, planFilters,
  restrictAnonymousSeedRule, seedAnonymousAllowRule, targetsEntity, targetUserIds,
} from '../rules.js'
import type { CoreLogger } from '../eventbus.js'

function email(over: Partial<ParsedEmail> = {}): ParsedEmail {
  return {
    from: 'Billing@Example.com',
    to: ['alice@acme.test', 'team+inbox@acme.test'],
    cc: ['boss@acme.test'],
    bcc: [],
    subject: 'Welcome to Acme!',
    body: 'Hello Alice, your invoice #42 is ready.',
    headers: { 'X-Project-ID': 'PRJ-42', 'Message-ID': '<m1@example.com>', 'Content-Type': 'text/plain' },
    ...over,
  }
}

const silent: CoreLogger = { warn: () => {} }
type ConditionArg = Parameters<typeof matchesCondition>[0]
const cond = (field: ConditionArg['field'], op: ConditionArg['op'], value: string) => ({ field, op, value })
const group = (logic: 'ALL' | 'ANY', conditions: ReturnType<typeof cond>[]) => ({ logic, conditions })
const rule = (r: Partial<VisibilityRule> & { kind: VisibilityRule['kind']; targets: VisibilityRule['targets'] }): VisibilityRule => ({
  id: r.id ?? `rule-${Math.random().toString(36).slice(2)}`,
  enabled: true,
  match: r.match ?? group('ALL', [cond({ kind: 'subject' }, 'matches_regex', '.*')]),
  ...r,
})

describe('field extraction', () => {
  it('header name matching is case-insensitive', () => {
    expect(fieldValues({ kind: 'header', name: 'x-project-id' }, email())).toEqual(['PRJ-42'])
    expect(fieldValues({ kind: 'header', name: 'X-PROJECT-ID' }, email())).toEqual(['PRJ-42'])
    expect(fieldValues({ kind: 'header', name: 'X-Missing' }, email())).toEqual([])
  })
  it('list fields map straight through; scalars wrap', () => {
    expect(fieldValues({ kind: 'to' }, email())).toEqual(['alice@acme.test', 'team+inbox@acme.test'])
    expect(fieldValues({ kind: 'bcc' }, email())).toEqual([])
    expect(fieldValues({ kind: 'from' }, email())).toEqual(['Billing@Example.com'])
    expect(fieldValues({ kind: 'subject' }, email())).toEqual(['Welcome to Acme!'])
    expect(fieldValues({ kind: 'body' }, email())).toEqual(['Hello Alice, your invoice #42 is ready.'])
  })
})

describe('condition operators — truth table', () => {
  const cases: Array<[ReturnType<typeof cond>, ParsedEmail | undefined, boolean]> = [
    // contains (case-insensitive substring)
    [cond({ kind: 'subject' }, 'contains', 'welcome'), undefined, true],
    [cond({ kind: 'subject' }, 'contains', 'WELCOME TO ACME!'), undefined, true],
    [cond({ kind: 'subject' }, 'contains', 'goodbye'), undefined, false],
    [cond({ kind: 'from' }, 'contains', 'billing@example.com'), undefined, true], // case-insensitive on sender
    [cond({ kind: 'body' }, 'contains', 'invoice #42'), undefined, true],
    [cond({ kind: 'body' }, 'contains', ''), undefined, true], // empty needle contains-match is vacuously true
    // multi-value list quantification: ANY element satisfies
    [cond({ kind: 'to' }, 'contains', 'alice@'), undefined, true],
    [cond({ kind: 'to' }, 'contains', 'bob@'), undefined, false],
    [cond({ kind: 'cc' }, 'equals', 'BOSS@acme.test'), undefined, true],
    [cond({ kind: 'bcc' }, 'contains', 'anything'), undefined, false], // empty list -> no match
    // equals (whole-value, case-insensitive)
    [cond({ kind: 'subject' }, 'equals', 'welcome to acme!'), undefined, true],
    [cond({ kind: 'subject' }, 'equals', 'welcome'), undefined, false],
    [cond({ kind: 'from' }, 'equals', 'billing@example.com'), undefined, true],
    // starts_with / ends_with
    [cond({ kind: 'subject' }, 'starts_with', 'Wel'), undefined, true],
    [cond({ kind: 'subject' }, 'starts_with', 'welcome to acme! yes'), undefined, false],
    [cond({ kind: 'subject' }, 'ends_with', 'ACME!'), undefined, true],
    [cond({ kind: 'to' }, 'starts_with', 'team+'), undefined, true],
    [cond({ kind: 'to' }, 'ends_with', '@acme.test'), undefined, true],
    // not_contains (vacuously true over empty lists / missing headers)
    [cond({ kind: 'subject' }, 'not_contains', 'invoice'), undefined, true],
    [cond({ kind: 'subject' }, 'not_contains', 'welcome'), undefined, false],
    [cond({ kind: 'bcc' }, 'not_contains', 'x'), undefined, true],
    [cond({ kind: 'header', name: 'X-Missing' }, 'not_contains', 'x'), undefined, true],
    [cond({ kind: 'header', name: 'X-Missing' }, 'contains', 'x'), undefined, false],
    [cond({ kind: 'header', name: 'content-type' }, 'contains', 'TEXT/PLAIN'), undefined, true],
    // matches_regex (pattern as authored, case-sensitive)
    [cond({ kind: 'subject' }, 'matches_regex', '^Welcome'), undefined, true],
    [cond({ kind: 'subject' }, 'matches_regex', '^welcome'), undefined, false],
    [cond({ kind: 'body' }, 'matches_regex', 'invoice #\\d+'), undefined, true],
    [cond({ kind: 'to' }, 'matches_regex', '^team\\+inbox@'), undefined, true],
    [cond({ kind: 'subject' }, 'matches_regex', '.*'), undefined, true], // even for empty subject
    [cond({ kind: 'subject' }, 'matches_regex', '.*'), email({ subject: '' }), true],
  ]
  it.each(cases.map((c): [(typeof c)[0], boolean] => [c[0], c[2]]))(
    '%s', (c, expected) => {
      expect(matchesCondition(c, email(), silent)).toBe(expected)
    },
  )
})

describe('matches_regex: invalid patterns never throw', () => {
  it('malformed patterns are non-matches and get logged', () => {
    const warn = vi.fn()
    const logger: CoreLogger = { warn }
    for (const bad of ['[unclosed', '(unclosed', '*oops', 'a{2,1}', 'trailing\\']) {
      expect(matchesCondition(cond({ kind: 'subject' }, 'matches_regex', bad), email(), logger)).toBe(false)
    }
    expect(warn).toHaveBeenCalledTimes(5)
  })
  it('a deny rule with a broken regex can never hide anything', () => {
    const rules = [rule({ kind: 'deny', targets: [{ kind: 'anonymous' }], match: group('ALL', [cond({ kind: 'subject' }, 'matches_regex', '[')]) })]
    expect(isVisibleTo(email(), rules, { kind: 'anonymous' }, { logger: silent })).toBe(false) // no allow + not admin
    // with an allow present, the broken deny is inert:
    rules.unshift(rule({ kind: 'allow', targets: [{ kind: 'anonymous' }] }))
    expect(isVisibleTo(email(), rules, { kind: 'anonymous' }, { logger: silent })).toBe(true)
  })
  it('compilePattern returns null for invalid, RegExp for valid', () => {
    expect(compilePattern('(', silent)).toBeNull()
    expect(compilePattern('a+', silent)).toBeInstanceOf(RegExp)
  })
})

describe('group logic (ALL / ANY)', () => {
  const e = email()
  it('ALL: every condition must match', () => {
    expect(matchesGroup(group('ALL', [
      cond({ kind: 'subject' }, 'contains', 'welcome'),
      cond({ kind: 'from' }, 'contains', 'billing@'),
    ]), e, silent)).toBe(true)
    expect(matchesGroup(group('ALL', [
      cond({ kind: 'subject' }, 'contains', 'welcome'),
      cond({ kind: 'from' }, 'contains', 'nope@'),
    ]), e, silent)).toBe(false)
  })
  it('ANY: one condition suffices', () => {
    expect(matchesGroup(group('ANY', [
      cond({ kind: 'subject' }, 'contains', 'goodbye'),
      cond({ kind: 'from' }, 'contains', 'billing@'),
    ]), e, silent)).toBe(true)
    expect(matchesGroup(group('ANY', [
      cond({ kind: 'subject' }, 'contains', 'goodbye'),
      cond({ kind: 'from' }, 'contains', 'nope@'),
    ]), e, silent)).toBe(false)
  })
  it('empty conditions => non-match (defensive; schema forbids)', () => {
    expect(matchesGroup({ logic: 'ALL', conditions: [] }, e, silent)).toBe(false)
    expect(matchesGroup({ logic: 'ANY', conditions: [] }, e, silent)).toBe(false)
  })
})

describe('deny precedence — deny wins regardless of order or specificity', () => {
  const anonSpecificAllow = rule({
    kind: 'allow', targets: [{ kind: 'anonymous' }],
    match: group('ALL', [cond({ kind: 'subject' }, 'contains', 'welcome')]),
  })
  const anonBroadDeny = rule({
    kind: 'deny', targets: [{ kind: 'anonymous' }],
    match: group('ALL', [cond({ kind: 'subject' }, 'matches_regex', '.*')]),
  })
  it('allow-then-deny: hidden', () => {
    expect(isVisibleTo(email(), [anonSpecificAllow, anonBroadDeny], { kind: 'anonymous' }, { logger: silent })).toBe(false)
  })
  it('deny-then-allow: hidden (order irrelevant)', () => {
    expect(isVisibleTo(email(), [anonBroadDeny, anonSpecificAllow], { kind: 'anonymous' }, { logger: silent })).toBe(false)
  })
  it('specific allow does not outrank broad deny', () => {
    // anonSpecificAllow matches; the deny also matches — deny wins even though
    // the allow is strictly more specific.
    expect(isVisibleTo(email(), [anonSpecificAllow, anonBroadDeny], { kind: 'user', userId: 'u1', isAdmin: false }, { logger: silent })).toBe(false)
  })
  it('deny targeting a group a user belongs to wins over direct allow', () => {
    const allowUser = rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u1' }] })
    const denyGroup = rule({ kind: 'deny', targets: [{ kind: 'group', groupId: 'g1' }] })
    expect(isVisibleTo(email(), [allowUser, denyGroup], { kind: 'user', userId: 'u1', groupIds: ['g1'] }, { logger: silent })).toBe(false)
  })
  it('deny targeting someone else does not affect the viewer', () => {
    const denyOther = rule({ kind: 'deny', targets: [{ kind: 'user', userId: 'u9' }] })
    const allowAnon = rule({ kind: 'allow', targets: [{ kind: 'anonymous' }] })
    expect(isVisibleTo(email(), [denyOther, allowAnon], { kind: 'anonymous' }, { logger: silent })).toBe(true)
  })
  it('disabled rules are ignored entirely', () => {
    const disabledDeny = { ...anonBroadDeny, enabled: false }
    expect(isVisibleTo(email(), [anonSpecificAllow, disabledDeny], { kind: 'anonymous' }, { logger: silent })).toBe(true)
    const disabledAllow = { ...anonSpecificAllow, enabled: false }
    expect(isVisibleTo(email(), [disabledAllow], { kind: 'anonymous' }, { logger: silent })).toBe(false)
  })
  it('non-matching rules never apply', () => {
    const allow = rule({ kind: 'allow', targets: [{ kind: 'anonymous' }], match: group('ALL', [cond({ kind: 'subject' }, 'contains', 'goodbye')]) })
    expect(isVisibleTo(email(), [allow], { kind: 'anonymous' }, { logger: silent })).toBe(false)
  })
})

describe('no-rule default: visible to admins only', () => {
  it('no rules at all: admin sees, user and anonymous do not', () => {
    expect(isVisibleTo(email(), [], { kind: 'user', userId: 'a1', isAdmin: true }, { logger: silent })).toBe(true)
    expect(isVisibleTo(email(), [], { kind: 'user', userId: 'u1', isAdmin: false }, { logger: silent })).toBe(false)
    expect(isVisibleTo(email(), [], { kind: 'anonymous' }, { logger: silent })).toBe(false)
  })
  it('admin sees rule-covered messages too, unless explicitly denied to them', () => {
    const allowUserOnly = rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u1' }] })
    expect(isVisibleTo(email(), [allowUserOnly], { kind: 'user', userId: 'a1', isAdmin: true }, { logger: silent })).toBe(true)
    const denyAdminGroup = rule({ kind: 'deny', targets: [{ kind: 'group', groupId: 'g-admins' }] })
    expect(isVisibleTo(email(), [allowUserOnly, denyAdminGroup], { kind: 'user', userId: 'a1', isAdmin: true, groupIds: ['g-admins'] }, { logger: silent })).toBe(false)
  })
  it('message matched only by an allow for someone else stays hidden from a non-admin viewer', () => {
    const allowOther = rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u2' }] })
    expect(isVisibleTo(email(), [allowOther], { kind: 'user', userId: 'u1', isAdmin: false }, { logger: silent })).toBe(false)
  })
})

describe('bootstrap: seeded allow-all-to-anonymous + first-login modal flip', () => {
  const edgeEmails = [
    email(),
    email({ subject: '', body: '', from: '', to: [], cc: [], bcc: [], headers: {} }),
    email({ subject: 'multi\nline', body: 'x' }),
  ]
  it('fresh install: anonymous sees EVERY message (seed rule matches all)', () => {
    const rules = [seedAnonymousAllowRule()]
    for (const e of edgeEmails) {
      expect(isVisibleTo(e, rules, { kind: 'anonymous' }, { logger: silent })).toBe(true)
      expect(createRulesEngine().visibilityFor(e, rules).anonymous).toBe(true)
    }
  })
  it('modal "Restrict" (flip to deny-all): anonymous sees nothing, admins still do', () => {
    const rules = [restrictAnonymousSeedRule()]
    for (const e of edgeEmails) {
      expect(isVisibleTo(e, rules, { kind: 'anonymous' }, { logger: silent })).toBe(false)
      expect(isVisibleTo(e, rules, { kind: 'user', userId: 'a1', isAdmin: true }, { logger: silent })).toBe(true)
      expect(createRulesEngine().visibilityFor(e, rules).anonymous).toBe(false)
    }
  })
  it('modal "Restrict" alternative (disable seed rule): no-rule default hides from anonymous', () => {
    const rules = [disableRule(seedAnonymousAllowRule())]
    expect(isVisibleTo(email(), rules, { kind: 'anonymous' }, { logger: silent })).toBe(false)
    expect(isVisibleTo(email(), rules, { kind: 'user', userId: 'a1', isAdmin: true }, { logger: silent })).toBe(true)
  })
  it('flip preserves the rule id (in-place update, not delete+insert)', () => {
    expect(restrictAnonymousSeedRule().id).toBe(seedAnonymousAllowRule().id)
  })
  it('deny-all flip coexists with a targeted allow: named user visible, anonymous not', () => {
    const rules = [restrictAnonymousSeedRule(), rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u1' }] })]
    expect(isVisibleTo(email(), rules, { kind: 'anonymous' }, { logger: silent })).toBe(false)
    expect(isVisibleTo(email(), rules, { kind: 'user', userId: 'u1', isAdmin: false }, { logger: silent })).toBe(true)
  })
})

describe('visibilityFor — target-level truth', () => {
  const engine = createRulesEngine({
    logger: silent,
    resolveGroupMembers: (g) => (g === 'g1' ? ['u2', 'u3'] : g === 'g2' ? ['u1'] : []),
  })
  it('empty rules: nobody in the users map, anonymous false', () => {
    expect(engine.visibilityFor(email(), [])).toEqual({ anonymous: false, users: {} })
  })
  it('multi-target rule (user + group + anonymous)', () => {
    const r = rule({ kind: 'allow', targets: [{ kind: 'anonymous' }, { kind: 'user', userId: 'u1' }, { kind: 'group', groupId: 'g1' }] })
    expect(engine.visibilityFor(email(), [r])).toEqual({
      anonymous: true,
      users: { u1: true, u2: true, u3: true },
    })
  })
  it('deny listed AFTER allow still wins in the users map', () => {
    const allow = rule({ kind: 'allow', targets: [{ kind: 'group', groupId: 'g1' }] })
    const deny = rule({ kind: 'deny', targets: [{ kind: 'user', userId: 'u2' }] })
    expect(engine.visibilityFor(email(), [allow, deny]).users).toEqual({ u2: false, u3: true })
  })
  it('deny listed BEFORE allow still wins', () => {
    const deny = rule({ kind: 'deny', targets: [{ kind: 'user', userId: 'u2' }] })
    const allow = rule({ kind: 'allow', targets: [{ kind: 'group', groupId: 'g1' }] })
    expect(engine.visibilityFor(email(), [deny, allow]).users).toEqual({ u2: false, u3: true })
  })
  it('non-matching rules do not mark users', () => {
    const r = rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u1' }], match: group('ALL', [cond({ kind: 'subject' }, 'contains', 'nope')]) })
    expect(engine.visibilityFor(email(), [r]).users).toEqual({})
  })
  it('unknown group resolves to no members', () => {
    const r = rule({ kind: 'allow', targets: [{ kind: 'group', groupId: 'ghost' }] })
    expect(engine.visibilityFor(email(), [r])).toEqual({ anonymous: false, users: {} })
  })
  it('target helpers honor the resolver', () => {
    expect(targetUserIds({ kind: 'group', groupId: 'g2' }, (g) => (g === 'g2' ? ['u1'] : []))).toEqual(['u1'])
    expect(targetUserIds({ kind: 'anonymous' })).toEqual([])
    expect(targetsEntity({ kind: 'group', groupId: 'g1' }, { kind: 'user', userId: 'u3', groupIds: ['g1'] })).toBe(true)
    expect(targetsEntity({ kind: 'group', groupId: 'g1' }, { kind: 'user', userId: 'u3' }, (g) => (g === 'g1' ? ['u3'] : []))).toBe(true)
    expect(targetsEntity({ kind: 'anonymous' }, { kind: 'user', userId: 'u1' })).toBe(false)
  })
})

describe('per-user filters — order, stop flag, actions', () => {
  const f = (id: string, order: number, over: Partial<MessageFilter> = {}): MessageFilter => ({
    id, userId: 'u1', order, stop: false,
    match: group('ALL', [cond({ kind: 'subject' }, 'contains', 'welcome')]),
    actions: [{ type: 'markRead' }],
    ...over,
  })
  const starFilter = (id: string, order: number, stop = false): MessageFilter =>
    f(id, order, { stop, actions: [{ type: 'star' }, { type: 'moveTo', folderIds: ['finance'] }] })

  it('runs in user-defined order, not array order', () => {
    const plan = planFilters([f('second', 2, { actions: [{ type: 'star' }] }), f('first', 1)], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['first', 'second'])
    expect(plan.actions.map((a) => a.type)).toEqual(['markRead', 'star'])
  })
  it('all matching filters run by default', () => {
    const plan = planFilters([f('a', 1), f('b', 2), f('c', 3)], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['a', 'b', 'c'])
    expect(plan.stoppedAfterFilterId).toBeNull()
  })
  it('stop flag halts further filters (its own actions still apply)', () => {
    const plan = planFilters([f('a', 1, { stop: true }), f('b', 2)], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['a'])
    expect(plan.stoppedAfterFilterId).toBe('a')
  })
  it('stop on a middle filter skips only later ones', () => {
    const plan = planFilters([f('a', 1), f('b', 2, { stop: true }), f('c', 3)], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['a', 'b'])
  })
  it('non-matching filters are skipped, stop flag irrelevant for them', () => {
    const plan = planFilters([
      f('skip', 1, { stop: true, match: group('ALL', [cond({ kind: 'subject' }, 'contains', 'nope')]) }),
      f('hit', 2),
    ], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['hit'])
  })
  it('ties in order break deterministically by id', () => {
    const plan = planFilters([f('zzz', 1), f('aaa', 1)], email(), silent)
    expect(plan.appliedFilterIds).toEqual(['aaa', 'zzz'])
  })
  it('filters can match on any condition field incl. headers', () => {
    const byHeader = f('hdr', 1, { match: group('ALL', [cond({ kind: 'header', name: 'x-project-id' }, 'equals', 'prj-42')]) })
    expect(planFilters([byHeader], email(), silent).appliedFilterIds).toEqual(['hdr'])
  })
})

describe('computeFilterEffect — folding multi-filter actions', () => {
  it('markRead + star + delete merge', () => {
    expect(computeFilterEffect([{ type: 'markRead' }, { type: 'star' }, { type: 'delete' }]))
      .toEqual({ read: true, starred: true, deleted: true })
  })
  it('multiple moveTo fold into one replacement folder set (deduped)', () => {
    const effect = computeFilterEffect([
      { type: 'moveTo', folderIds: ['a', 'b'] },
      { type: 'moveTo', folderIds: ['b', 'c'] },
    ])
    expect(effect.folderIds).toEqual(['a', 'b', 'c'])
  })
  it('no moveTo => folderIds untouched (undefined, not empty)', () => {
    expect(computeFilterEffect([{ type: 'markRead' }]).folderIds).toBeUndefined()
  })
  it('star + moveTo together (star maps to the built-in Starred folder upstream)', () => {
    const plan = planFilters([
      { id: 's', userId: 'u1', order: 1, stop: false,
        match: { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'welcome' }] },
        actions: [{ type: 'star' }, { type: 'moveTo', folderIds: ['finance'] }] },
    ], email(), silent)
    expect(computeFilterEffect(plan.actions)).toEqual({ starred: true, folderIds: ['finance'] })
  })
})

describe('DefaultRulesEngine.applyFilterActions', () => {
  it('routes validated actions to the caller-provided sink', () => {
    const sink = vi.fn()
    const engine = createRulesEngine({ logger: silent, onFilterActions: sink })
    engine.applyFilterActions([{ type: 'markRead' }, { type: 'moveTo', folderIds: ['x'] }])
    expect(sink).toHaveBeenCalledWith([{ type: 'markRead' }, { type: 'moveTo', folderIds: ['x'] }])
    expect(engine.lastEffect()).toEqual({ read: true, folderIds: ['x'] })
  })
  it('rejects malformed action lists before storage sees them', () => {
    const sink = vi.fn()
    const engine = createRulesEngine({ logger: silent, onFilterActions: sink })
    expect(() => engine.applyFilterActions([{ type: 'nope' } as never])).toThrow()
    expect(() => engine.applyFilterActions([])).toThrow()
    expect(() => engine.applyFilterActions([{ type: 'moveTo' } as never])).toThrow() // missing folderIds
    expect(sink).not.toHaveBeenCalled()
  })
  it('sync-throwing and async-rejecting sinks are caught and logged', () => {
    const warn = vi.fn()
    const throwing = createRulesEngine({ logger: { warn }, onFilterActions: () => { throw new Error('boom') } })
    expect(() => throwing.applyFilterActions([{ type: 'star' }])).not.toThrow()
    const rejecting = createRulesEngine({ logger: { warn }, onFilterActions: () => Promise.reject(new Error('async boom')) })
    expect(() => rejecting.applyFilterActions([{ type: 'star' }])).not.toThrow()
    // let the microtask rejection handler run
    return Promise.resolve().then(() => {
      expect(warn).toHaveBeenCalledTimes(2)
    })
  })
})

describe('processFiltersFor — filters run only after visibility', () => {
  it('invisible message: no filter actions at all', () => {
    const engine = createRulesEngine({ logger: silent })
    const viewer = { kind: 'user' as const, userId: 'u1', isAdmin: false }
    const out = engine.processFiltersFor(email(), [], viewer, [fAny()])
    expect(out.visible).toBe(false)
    expect(out.plan.appliedFilterIds).toEqual([])
    expect(out.effect).toEqual({})
  })
  it('visible message: filters applied, effect computed', () => {
    const engine = createRulesEngine({ logger: silent })
    const viewer = { kind: 'user' as const, userId: 'u1', isAdmin: false }
    const allow = rule({ kind: 'allow', targets: [{ kind: 'user', userId: 'u1' }] })
    const out = engine.processFiltersFor(email(), [allow], viewer, [
      fAny('f1', 1, [{ type: 'moveTo', folderIds: ['work'] }], true),
      fAny('f2', 2, [{ type: 'star' }]),
    ])
    expect(out.visible).toBe(true)
    expect(out.plan.appliedFilterIds).toEqual(['f1'])
    expect(out.effect).toEqual({ folderIds: ['work'] })
  })
})

function fAny(id = 'any', order = 1, actions: MessageFilter['actions'] = [{ type: 'markRead' }], stop = false): MessageFilter {
  return { id, userId: 'u1', order, stop, actions, match: group('ALL', [cond({ kind: 'subject' }, 'matches_regex', '.*')]) }
}
