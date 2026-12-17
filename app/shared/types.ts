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
export type MessageTab = 'html' | 'text' | 'raw'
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

// ---------- admin settings (proposed: GET/PATCH /admin/settings) ----------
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
  secretSet: boolean
  /** shared contract shape (WebhookBoundTarget) — never a "kind:id" string */
  boundTarget: WebhookBoundTarget
  attempts: number
  enabled: boolean
  createdAt: string
}
export interface WebhookDelivery {
  id: string
  webhookId: string
  messageId: string | null
  status: 'delivered' | 'failed' | 'retrying'
  responseCode: number | null
  attemptedAt: string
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
export interface FiltersRunResult { applied: number }
export interface SetupStatus { needsSetup: boolean }

// helper reused by rules + filters editors in UI
export interface TargetDraft {
  kind: 'anonymous' | 'user' | 'group'
  targetId: string
}
export type { ConditionGroup, MessageSummary }
