// Shared constants for the storage layer.
// Decisions (see storage README section in final report):
//  - the anonymous shared identity is a real row in `users` with a fixed id, so
//    per-user state (read/starred/folders/deleted) works for it exactly like any user.
//  - system folders are per-user rows flagged system=true (ARCHITECTURE §9.3).

export const ANONYMOUS_USER_ID = 'anonymous'
export const ANONYMOUS_EMAIL = 'anonymous@mailcollect.invalid'

export const SYSTEM_FOLDERS = ['Inbox', 'Starred', 'Archive'] as const
export type SystemFolder = (typeof SYSTEM_FOLDERS)[number]

/** Id of the seeded `allow all -> anonymous` visibility rule (bootstrap). */
export const SEED_ALLOW_ALL_RULE_ID = 'seed-allow-all-anonymous'

/** Settings keys persisted in `settings`. */
export const SETTINGS_KEYS = {
  anonymousAllowAllSeed: 'anonymous.allowAllSeed',
  adminOnboardingDone: 'admin.onboardingDone',
  linkCheckEnabled: 'admin.linkCheckEnabled',
  vapid: 'push.vapid',
} as const

/** Refresh-token lifetime: 30 days (revocable, DB-backed — ARCHITECTURE §3). */
export const REFRESH_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** SQLite busy_timeout — WAL + busy_timeout mandated by PROJECT_NOTES (§SQLite Specifics). */
export const SQLITE_BUSY_TIMEOUT_MS = 5000
