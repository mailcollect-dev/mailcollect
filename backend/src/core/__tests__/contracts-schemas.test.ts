// Edge cases for the additive shared contracts consumed by core + api.
import { describe, expect, it } from 'vitest'
import {
  AdminSettingsPatch, ApiTokenCreateRequest, CreateAdminRequest, GroupCreateRequest,
  GroupUpdateRequest, MessageReleaseRequest, RetentionPolicy, SetupWizardRequest,
  UserCreateRequest, UserUpdateRequest, VisibilityRuleCreateRequest,
  WebhookCreateRequest, WebhookUpdateRequest,
} from '@mailcollect/shared'

const ok = <T>(schema: { parse: (v: unknown) => T }, v: unknown): T => schema.parse(v)
const fails = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown): boolean =>
  !schema.safeParse(v).success

describe('UserCreateRequest / UserUpdateRequest', () => {
  it('accepts a minimal create, applies no hidden defaults', () => {
    expect(ok(UserCreateRequest, { email: 'a@b.test', password: '12345678' }))
      .toEqual({ email: 'a@b.test', password: '12345678' })
  })
  it('rejects bad email, short password, oversized password, empty name', () => {
    expect(fails(UserCreateRequest, { email: 'nope', password: '12345678' })).toBe(true)
    expect(fails(UserCreateRequest, { email: 'a@b.test', password: '1234567' })).toBe(true)
    expect(fails(UserCreateRequest, { email: 'a@b.test', password: 'x'.repeat(501) })).toBe(true)
    expect(fails(UserCreateRequest, { email: 'a@b.test', password: '12345678', name: '' })).toBe(true)
    expect(fails(UserCreateRequest, { password: '12345678' })).toBe(true) // email required
  })
  it('update: every field optional, role enum locked, name nullable', () => {
    expect(ok(UserUpdateRequest, {})).toEqual({})
    expect(ok(UserUpdateRequest, { enabled: false })).toEqual({ enabled: false })
    expect(ok(UserUpdateRequest, { name: null })).toEqual({ name: null })
    expect(fails(UserUpdateRequest, { role: 'superadmin' })).toBe(true)
    expect(fails(UserUpdateRequest, { role: 'admin', email: 'nope' })).toBe(true)
  })
})

describe('GroupCreateRequest / GroupUpdateRequest', () => {
  it('memberIds defaults to [] on create; full-replace semantics on update', () => {
    expect(ok(GroupCreateRequest, { name: 'devs' })).toEqual({ name: 'devs', memberIds: [] })
    expect(ok(GroupUpdateRequest, { memberIds: [] })).toEqual({ memberIds: [] }) // clearing allowed
    expect(fails(GroupCreateRequest, { name: '' })).toBe(true)
    expect(fails(GroupCreateRequest, { name: 'x'.repeat(101) })).toBe(true)
    expect(fails(GroupUpdateRequest, {})).toBe(false) // empty patch is structurally valid (route decides 400 policy)
  })
})

describe('VisibilityRuleCreateRequest', () => {
  const match = { logic: 'ALL', conditions: [{ field: { kind: 'subject' }, op: 'contains', value: 'x' }] }
  it('enabled defaults true; targets required min 1; discriminated targets enforced', () => {
    expect(ok(VisibilityRuleCreateRequest, { kind: 'allow', targets: [{ kind: 'anonymous' }], match }).enabled).toBe(true)
    expect(fails(VisibilityRuleCreateRequest, { kind: 'allow', targets: [], match })).toBe(true)
    expect(fails(VisibilityRuleCreateRequest, { kind: 'allow', targets: [{ kind: 'user' }], match })).toBe(true) // missing userId
    expect(fails(VisibilityRuleCreateRequest, { kind: 'maybe', targets: [{ kind: 'anonymous' }], match })).toBe(true)
    expect(fails(VisibilityRuleCreateRequest, {
      kind: 'allow', targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [] }, // min 1 condition
    })).toBe(true)
    expect(fails(VisibilityRuleCreateRequest, {
      kind: 'allow', targets: [{ kind: 'anonymous' }],
      match: { logic: 'ALL', conditions: [{ field: { kind: 'nope' }, op: 'contains', value: 'x' }] },
    })).toBe(true)
  })
})

describe('Webhook create/update — HMAC secret + explicit bound target', () => {
  const target = { kind: 'rule', ruleId: 'r1' }
  it('accepts minimal + full forms, applies defaults', () => {
    expect(ok(WebhookCreateRequest, { url: 'https://hook.test/x', boundTarget: target }))
      .toEqual({ url: 'https://hook.test/x', boundTarget: target, attempts: 5, enabled: true })
    const full = ok(WebhookCreateRequest, {
      url: 'http://localhost:9/webhook', boundTarget: { kind: 'group', groupId: 'g1' },
      secret: 'signing-key-long', attempts: 10, enabled: false,
    })
    expect(full.secret).toBe('signing-key-long')
  })
  it('rejects: non-url, short secret, implicit/no bound target, attempts out of range', () => {
    expect(fails(WebhookCreateRequest, { url: 'ftp://x.test', boundTarget: target })).toBe(true)
    expect(fails(WebhookCreateRequest, { url: 'not a url', boundTarget: target })).toBe(true)
    expect(fails(WebhookCreateRequest, { url: 'https://x.test', boundTarget: target, secret: 'short' })).toBe(true)
    expect(fails(WebhookCreateRequest, { url: 'https://x.test' })).toBe(true) // bound target mandatory
    expect(fails(WebhookCreateRequest, { url: 'https://x.test', boundTarget: { kind: 'whatever' } })).toBe(true)
    expect(fails(WebhookCreateRequest, { url: 'https://x.test', boundTarget: target, attempts: 0 })).toBe(true)
    expect(fails(WebhookCreateRequest, { url: 'https://x.test', boundTarget: target, attempts: 21 })).toBe(true)
  })
  it('update: null secret clears the HMAC key', () => {
    expect(ok(WebhookUpdateRequest, { secret: null })).toEqual({ secret: null })
    expect(ok(WebhookUpdateRequest, { enabled: false })).toEqual({ enabled: false })
    expect(fails(WebhookUpdateRequest, { url: 'nope' })).toBe(true)
  })
})

describe('ApiTokenCreateRequest', () => {
  it('scopes default to user; expiry nullable or ISO datetime', () => {
    expect(ok(ApiTokenCreateRequest, {})).toEqual({ scopes: 'user' })
    expect(ok(ApiTokenCreateRequest, { scopes: 'admin', expiresAt: '2027-01-01T00:00:00Z' }).expiresAt)
      .toBe('2027-01-01T00:00:00Z')
    expect(ok(ApiTokenCreateRequest, { expiresAt: null }).expiresAt).toBeNull()
    expect(fails(ApiTokenCreateRequest, { scopes: 'root' })).toBe(true)
    expect(fails(ApiTokenCreateRequest, { expiresAt: 'tomorrow' })).toBe(true)
    expect(fails(ApiTokenCreateRequest, { label: '' })).toBe(true)
  })
})

describe('MessageReleaseRequest — forward needs recipients, replay must not carry them', () => {
  it('forward: to required, non-empty, valid emails', () => {
    expect(ok(MessageReleaseRequest, { mode: 'forward', to: ['real@user.test'] })).toEqual({
      mode: 'forward', to: ['real@user.test'],
    })
    expect(fails(MessageReleaseRequest, { mode: 'forward' })).toBe(true)
    expect(fails(MessageReleaseRequest, { mode: 'forward', to: [] })).toBe(true)
    expect(fails(MessageReleaseRequest, { mode: 'forward', to: ['nope'] })).toBe(true)
  })
  it('replay: no to field in the envelope', () => {
    expect(ok(MessageReleaseRequest, { mode: 'replay' })).toEqual({ mode: 'replay' })
    expect(fails(MessageReleaseRequest, { mode: 'replay', to: ['x@y.test'] })).toBe(true) // strict union member
    expect(fails(MessageReleaseRequest, { mode: 'resend' })).toBe(true)
  })
})

describe('AdminSettingsPatch + RetentionPolicy — keep-forever defaults', () => {
  it('all optional: empty patch is valid (partial update)', () => {
    expect(ok(AdminSettingsPatch, {})).toEqual({})
  })
  it('anonymous visibility mode locked to the two notes modal outcomes', () => {
    expect(ok(AdminSettingsPatch, { anonymousVisibility: 'restricted' }).anonymousVisibility).toBe('restricted')
    expect(ok(AdminSettingsPatch, { anonymousVisibility: 'allow_all' }).anonymousVisibility).toBe('allow_all')
    expect(fails(AdminSettingsPatch, { anonymousVisibility: 'team_only' })).toBe(true)
  })
  it('retention caps: null/absent = keep forever; non-positive rejected', () => {
    expect(ok(AdminSettingsPatch, { retention: {} })).toEqual({ retention: {} })
    expect(ok(AdminSettingsPatch, { retention: { ttlSeconds: 86400, maxCount: 1000, maxSizeBytes: 1048576 } }))
      .toEqual({ retention: { ttlSeconds: 86400, maxCount: 1000, maxSizeBytes: 1048576 } })
    expect(ok(RetentionPolicy, { ttlSeconds: null })).toEqual({ ttlSeconds: null })
    expect(fails(AdminSettingsPatch, { retention: { ttlSeconds: 0 } })).toBe(true)
    expect(fails(AdminSettingsPatch, { retention: { maxCount: -5 } })).toBe(true)
    expect(fails(AdminSettingsPatch, { retention: { ttlSeconds: 1.5 } })).toBe(true)
  })
})

describe('CreateAdminRequest / SetupWizardRequest', () => {
  it('same payload shape under both route names', () => {
    expect(ok(CreateAdminRequest, { email: 'admin@acme.test', password: 'strong-pass' }))
      .toEqual(ok(SetupWizardRequest, { email: 'admin@acme.test', password: 'strong-pass' }))
    expect(fails(CreateAdminRequest, { email: 'admin@acme.test', password: 'short' })).toBe(true)
    expect(fails(CreateAdminRequest, { email: 'bad', password: 'strong-pass' })).toBe(true)
  })
})
