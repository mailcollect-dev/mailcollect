// Fixture identities + instance state for the harness stub: default rule set,
// admin, 2 users, 1 group (ARCHITECTURE §4). Tokens are fixed strings so CLI
// and API runners can pin them.
import { at } from './seed.mjs'

export const USERS = [
  { id: 'fx_admin', email: 'admin@mailcollect.test', name: 'Ada Root', role: 'admin', enabled: true, createdAt: at(90 * 24 * 3600), password: 'fixture-admin-pass' },
  { id: 'fx_user1', email: 'user@mailcollect.test', name: 'Sam User', role: 'user', enabled: true, createdAt: at(60 * 24 * 3600), password: 'fixture-user-pass' },
  { id: 'fx_user2', email: 'user2@mailcollect.test', name: 'Ida User', role: 'user', enabled: true, createdAt: at(30 * 24 * 3600), password: 'fixture-user2-pass' },
  { id: 'fx_disabled', email: 'disabled@mailcollect.test', name: 'Off User', role: 'user', enabled: false, createdAt: at(20 * 24 * 3600), password: 'fixture-off-pass' },
]

export const GROUPS = [
  { id: 'fx_group_devs', name: 'developers', memberIds: ['fx_user1', 'fx_user2'] },
]

// Bearer tokens (mc_ prefix per contract). `expired` exercises the
// AUTH_TOKEN_EXPIRED envelope path.
export const TOKENS = [
  { token: 'mc_fixture_admin', userId: 'fx_admin', scopes: 'admin' },
  { token: 'mc_fixture_user', userId: 'fx_user1', scopes: 'user' },
  { token: 'mc_fixture_expired', userId: 'fx_user1', scopes: 'user', expired: true },
]

export function systemFoldersFor(userId) {
  return [
    { id: `fx_folder_${userId}_inbox`, name: 'Inbox', system: true },
    { id: `fx_folder_${userId}_starred`, name: 'Starred', system: true },
    { id: `fx_folder_${userId}_archive`, name: 'Archive', system: true },
  ]
}

// Fixture folder referenced by message fixture data (anonymous-equivalent view).
export const EXTRA_FOLDERS = [
  { id: 'fx_folder_archive', name: 'Archive', system: false },
  { id: 'fx_folder_finance', name: 'Finance', system: false },
]

export const RULES = [
  {
    id: 'fx_rule_allow_all_anon', kind: 'allow',
    targets: [{ kind: 'anonymous' }],
    match: { logic: 'ALL', conditions: [{ field: { kind: 'from' }, op: 'contains', value: '' }] },
    enabled: true,
  },
  {
    id: 'fx_rule_deny_phish_anon', kind: 'deny',
    targets: [{ kind: 'anonymous' }],
    match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'phishing' }] },
    enabled: true,
  },
  {
    id: 'fx_rule_allow_dev_group', kind: 'allow',
    targets: [{ kind: 'group', groupId: 'fx_group_devs' }],
    match: { logic: 'ALL', conditions: [{ field: { kind: 'header', name: 'X-Mailer' }, op: 'contains', value: 'Mailer' }] },
    enabled: true,
  },
]

export const FILTERS = [
  {
    id: 'fx_filter_1', userId: 'fx_user1', order: 0, stop: false,
    match: { logic: 'ANY', conditions: [{ field: { kind: 'from' }, op: 'contains', value: 'ci@mailcollect.test' }] },
    actions: [{ type: 'markRead' }],
  },
]
