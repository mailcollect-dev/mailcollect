// Mock-API types not (yet) in @mailcollect/shared. Every field the mock serves that
// has a shared contract type uses that type directly; these are the mock-local
// extensions (prefs, admin settings, threads, webhooks, audit). Proposed contract
// additions are flagged for the integrator in the builder report.
import type { ConditionGroup, MessageSummary, WsEvent, WebhookBoundTarget } from '@mailcollect/shared'

// ---------- error HTTP mapping (proposed for shared/) ----------
export const ERROR_HTTP_STATUS: Record<string, number> = {
  AUTH_REQUIRED: 401,
  AUTH_INVALID: 401,
  AUTH_TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 422,
  RATE_LIMITED: 429,
  RULE_DENY: 403,
  INTERNAL: 500,
  UPSTREAM_UNAVAILABLE: 502,
}

// ---------- identity ----------
export interface MockUserRef {
  id: string
  email: string
  name: string | null
  role: 'admin' | 'user'
  enabled: boolean
  createdAt: string
  hasPassword: boolean
}
export interface MeResponse {
  // null user => anonymous shared identity (when anonymous access is enabled)
  user: { id: string; email: string; name: string | null; role: 'admin' | 'user' } | null
}

// ---------- per-user prefs (proposed contract addition: GET/PATCH /me/prefs) ----------
export type ThemePref = 'system' | 'light' | 'dark'
export type MessageTab = 'html' | 'text' | 'headers' | 'raw' | 'analysis'
export interface Prefs {
  theme: ThemePref
  shortcutsEnabled: boolean
  threadingEnabled: boolean
  splitView: boolean
  lastMessageTab: MessageTab
  adminWarningSeen: boolean
}
export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  shortcutsEnabled: true,
  threadingEnabled: true,
  splitView: true,
  lastMessageTab: 'html',
  adminWarningSeen: false,
}

// ---------- admin settings: MOCK-STORE-INTERNAL shape only ----------
// integ-fix2 H1: the HTTP wire shape is the shared AdminSettingsView
// ({anonymousVisibility, onboardingDone, retention{...}}); these flat fields are
// an internal storage detail mapped by the admin/settings handlers.
export interface AdminSettings {
  retentionDays: number | null
  maxMessageCount: number | null
  maxStoreSizeMb: number | null
  anonymousEnabled: boolean
  seededAllowAllActive: boolean
  linkCheckEnabled: boolean
  /** derived view of the seeded allow-all rule, mirrors shared AdminSettingsPatch */
  anonymousVisibility?: 'allow_all' | 'restricted'
}

// ---------- admin entities ----------
export interface AdminGroup { id: string; name: string; memberIds: string[] }
export interface Webhook {
  id: string
  url: string
  /** integ-fix2 H3: the RECORD field is `binding` (shared WebhookView) —
   *  the same name the real backend serves; never `boundTarget` on the wire. */
  binding: WebhookBoundTarget
  /** the secret itself is never served; this flag replaces secretSet */
  hasSecret: boolean
  maxAttempts: number
  enabled: boolean
  status: string
  createdAt: string
  updatedAt: string
  /** namespace scoping + personal webhook owner (post-v1 namespaces/webhooks) */
  namespaceId?: string
  ownerUserId?: string | null
}
/** integ-fix2 H3: mirror of the backend DeliveryRecord wire (status
 *  ok|failed|pending, statusCode, attempt, error, durationMs, createdAt). */
export interface WebhookDelivery {
  id: string
  webhookId: string
  messageId: string | null
  attempt: number
  statusCode: number | null
  status: 'ok' | 'failed' | 'pending'
  error: string | null
  durationMs: number | null
  createdAt: string
}
export interface AuditEntry {
  id: string
  at: string
  actorEmail: string
  action: string
  target: string
}
export interface ApiTokenInfo {
  id: string
  label: string
  prefix: string
  createdAt: string
  expiresAt: string | null
}

// ---------- threads (proposed: GET /threads -> ThreadSummary[]) ----------
export interface ThreadSummary {
  id: string
  subject: string
  messages: MessageSummary[]
  unreadCount: number
}

// ---------- live updates ----------
export interface LiveEvent { seq: number; event: WsEvent }

// ---------- misc list responses ----------
export interface FolderUnreadCounts {
  /** unread per folder id (system folders included) */
  counts: Record<string, number>
  /** total per folder id */
  totals?: Record<string, number>
}
/** integ-fix2 L1: canonical POST /filters/run payload (backend wins). */
export interface FiltersRunResult { messagesProcessed: number; messagesChanged: number; filtersApplied: number }
export interface SetupStatus { needsSetup: boolean; seedAnonymousAllowEnabled?: boolean;
  /** true when the nitro layer forwards to the real backend (MC_BACKEND_URL) —
   *  mock-only UI (quick-fill, simulate, dev-reset) hides itself when set (L2) */
  proxyMode?: boolean }

// helper reused by rules + filters editors in UI
export interface TargetDraft {
  kind: 'anonymous' | 'user' | 'group'
  targetId: string
}
export type { ConditionGroup, MessageSummary }
