// Zero-config bootstrap (PROJECT_NOTES: Access Model / Visibility Rules -> Bootstrap).
// Every step is idempotent, so it is safe on every start:
//   1. the shared `anonymous` identity exists and has its system folders
//   2. every user has Inbox/Starred/Archive
//   3. the seeded `allow all -> anonymous` rule exists (the first-login modal flips it)
//   4. ADMIN_EMAIL/ADMIN_PASSWORD seed the first admin when none exists
import type { ConditionGroup } from '@mailcollect/shared'
import { ANONYMOUS_EMAIL, ANONYMOUS_USER_ID, SEED_ALLOW_ALL_RULE_ID, SETTINGS_KEYS } from './constants.js'
import { sql } from 'drizzle-orm'
import type { StorageHandles } from './index.js'

/**
 * The always-true condition group used by the seed rule: `starts_with ''` is true for
 * every value in both dialects, which satisfies ConditionGroup's min(1) condition rule.
 */
export const ALLOW_ALL_MATCH: ConditionGroup = {
  logic: 'ALL',
  conditions: [{ field: { kind: 'from' }, op: 'starts_with', value: '' }],
}

export interface BootstrapOptions {
  adminEmail?: string
  adminPassword?: string
}

export interface BootstrapResult {
  anonymousReady: boolean
  seedRuleReady: boolean
  adminCreated: string | null
}

export async function bootstrapStorage(
  storage: StorageHandles,
  options: BootstrapOptions = {},
): Promise<BootstrapResult> {
  const { users, folders, admin, db } = storage

  // Default namespace must exist before any ingest/route touches namespace_id.
  const ns = storage.schema.namespaces
  await db.run(
    sql`insert into ${ns} (id, slug, name, recipient_domains_json, is_default, created_at)
        values ('default', 'default', 'Default', '[]', ${db.f.trueLit}, '2026-01-01T00:00:00.000Z')
        on conflict (id) do nothing`,
  )

  await users.ensureSystemUser({
    id: ANONYMOUS_USER_ID,
    email: ANONYMOUS_EMAIL,
    name: 'Anonymous',
    role: 'user',
  })

  // System folders for every identity, including accounts created before this ran.
  const userRows = await db.all(sql`select id from users`)
  for (const row of userRows) await folders.ensureSystemFolders(String(row.id))

  const seedRuleReady = await ensureSeedRule(storage)
  if (seedRuleReady) {
    const flag = await admin.getSetting<boolean>(SETTINGS_KEYS.anonymousAllowAllSeed, false)
    if (!flag) await admin.setSetting(SETTINGS_KEYS.anonymousAllowAllSeed, true)
  }

  let adminCreated: string | null = null
  const email = options.adminEmail?.trim()
  const password = options.adminPassword
  if (email && password && !(await users.hasAnyAdmin())) {
    const created = await users.createUser({ email, password, name: 'Administrator', role: 'admin' })
    adminCreated = created.email
    await folders.ensureSystemFolders(created.id)
    await admin.logAudit({ actorUserId: created.id, action: 'admin.seed', targetType: 'user', targetId: created.id })
  }

  return { anonymousReady: true, seedRuleReady, adminCreated }
}

async function ensureSeedRule(storage: StorageHandles): Promise<boolean> {
  const { admin } = storage
  const existing = await admin.getRule(SEED_ALLOW_ALL_RULE_ID)
  if (existing) return true
  await admin.createRule({
    id: SEED_ALLOW_ALL_RULE_ID,
    kind: 'allow',
    targets: [{ kind: 'anonymous' }],
    match: ALLOW_ALL_MATCH,
    enabled: true,
    isSeed: true,
  })
  return true
}
