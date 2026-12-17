// MailCollect shared contracts. Single source of truth for API payloads,
// domain shapes and error codes. Extend in place; breaking changes go via the integrator.
import { z } from 'zod'

// ---------- error envelope ----------
export const ERROR_CODES = [
  'AUTH_REQUIRED', 'AUTH_INVALID', 'AUTH_TOKEN_EXPIRED', 'FORBIDDEN',
  'NOT_FOUND', 'CONFLICT', 'VALIDATION', 'RATE_LIMITED',
  'RULE_DENY', 'INTERNAL', 'UPSTREAM_UNAVAILABLE', 'UNSUPPORTED_MEDIA_TYPE',
] as const
export const ErrorEnvelope = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
  }),
})
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>

// ---------- condition groups (visibility rules AND per-user filters) ----------
export const ConditionField = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['from', 'to', 'cc', 'bcc', 'subject', 'body']) }),
  z.object({ kind: z.literal('header'), name: z.string().min(1).max(100) }),
])
export const ConditionOp = z.enum(['contains', 'not_contains', 'equals', 'starts_with', 'ends_with', 'matches_regex'])
export const Condition = z.object({ field: ConditionField, op: ConditionOp, value: z.string().max(2000) })
export const ConditionGroup = z.object({
  logic: z.enum(['ALL', 'ANY']),
  conditions: z.array(Condition).min(1).max(20),
})
export type ConditionGroup = z.infer<typeof ConditionGroup>
// additive: element-level types inferred from the consts above
export type ConditionField = z.infer<typeof ConditionField>
export type ConditionOp = z.infer<typeof ConditionOp>
export type Condition = z.infer<typeof Condition>

// ---------- identity / access ----------
export const RuleTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('anonymous') }),
  z.object({ kind: z.literal('user'), userId: z.string() }),
  z.object({ kind: z.literal('group'), groupId: z.string() }),
])
export type RuleTarget = z.infer<typeof RuleTarget>
export const VisibilityRule = z.object({
  id: z.string(),
  kind: z.enum(['allow', 'deny']),
  targets: z.array(RuleTarget).min(1),
  match: ConditionGroup,
  enabled: z.boolean(),
})
export type VisibilityRule = z.infer<typeof VisibilityRule>

// ---------- per-user filters ----------
export const FilterAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('markRead') }),
  z.object({ type: z.literal('moveTo'), folderIds: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('delete') }),
  z.object({ type: z.literal('star') }),
])
export type FilterAction = z.infer<typeof FilterAction>
export const MessageFilter = z.object({
  id: z.string(), userId: z.string(), order: z.number().int().min(0),
  stop: z.boolean().default(false),
  match: ConditionGroup,
  actions: z.array(FilterAction).min(1),
})
export type MessageFilter = z.infer<typeof MessageFilter>

// ---------- messages ----------
export const AttachmentMeta = z.object({
  id: z.string(), filename: z.string(), mimeType: z.string(), size: z.number().int().nonnegative(),
})
export const MessageSummary = z.object({
  id: z.string(), receivedAt: z.string().datetime(), from: z.string(),
  to: z.array(z.string()), subject: z.string(), snippet: z.string(),
  hasAttachments: z.boolean(), size: z.number().int(),
  read: z.boolean(), starred: z.boolean(), folderIds: z.array(z.string()),
})
export type MessageSummary = z.infer<typeof MessageSummary>
export const MessageDetail = MessageSummary.extend({
  cc: z.array(z.string()), bcc: z.array(z.string()),
  messageId: z.string().nullable(), inReplyTo: z.string().nullable(),
  references: z.array(z.string()),
  textBody: z.string().nullable(), htmlBody: z.string().nullable(),
  headers: z.array(z.object({ name: z.string(), value: z.string() })),
  attachments: z.array(AttachmentMeta),
})
export type MessageDetail = z.infer<typeof MessageDetail>

export const MessageStatePatch = z.object({
  read: z.boolean().optional(),
  starred: z.boolean().optional(),
  folderIds: z.array(z.string()).optional(),
})
export type MessageStatePatch = z.infer<typeof MessageStatePatch>

export const ListQuery = z.object({
  query: z.string().max(300).optional(),
  folder: z.string().optional(),
  read: z.enum(['all', 'read', 'unread']).optional(),
  starred: z.boolean().optional(),
  from: z.string().optional(), to: z.string().optional(), subject: z.string().optional(),
  before: z.string().datetime().optional(), after: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
})
export type ListQuery = z.infer<typeof ListQuery>
export const ListResult = z.object({
  items: z.array(MessageSummary),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
})
export type ListResult = z.infer<typeof ListResult>

// ---------- folders ----------
export const Folder = z.object({
  id: z.string(), name: z.string().min(1).max(100),
  system: z.boolean(), // Inbox/Starred/Archive are system rows
})
export type Folder = z.infer<typeof Folder>

// ---------- auth ----------
export const LoginRequest = z.object({ email: z.string().email(), password: z.string().min(1).max(500) })
export const SessionResponse = z.object({ accessToken: z.string(), user: z.object({
  id: z.string(), email: z.string(), name: z.string().nullable(), role: z.enum(['admin', 'user']),
}) })
export type SessionResponse = z.infer<typeof SessionResponse>

// ---------- realtime events (WS payloads) ----------
export const WsEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message_ingested'), message: MessageSummary }),
  z.object({ type: z.literal('state_changed'), messageId: z.string() }),
  z.object({ type: z.literal('rule_changed') }),
])
export type WsEvent = z.infer<typeof WsEvent>

// =====================================================================
// Additive contracts (wave 1, core/integrator) — existing shapes above
// are untouched; everything below is new surface for admin CRUD,
// message release, admin settings and bootstrap payloads.
// =====================================================================

// zod escape hatch: backend modules validate with the same zod instance
// that defines these schemas (pnpm strict node_modules — backend cannot
// import 'zod' directly).
export { z } from 'zod'

// ---------- admin user CRUD ----------
export const UserCreateRequest = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8).max(500), // assumption: 8-char floor, notes only mandate argon2id hashing
})
export type UserCreateRequest = z.infer<typeof UserCreateRequest>

export const UserUpdateRequest = z.object({
  email: z.string().email().optional(),
  name: z.string().min(1).max(100).nullable().optional(),
  role: z.enum(['admin', 'user']).optional(),
  enabled: z.boolean().optional(),
  password: z.string().min(8).max(500).optional(), // rotation; re-hashed + refresh chain revoked
})
export type UserUpdateRequest = z.infer<typeof UserUpdateRequest>

// ---------- admin group CRUD ----------
export const GroupCreateRequest = z.object({
  name: z.string().min(1).max(100),
  memberIds: z.array(z.string()).default([]),
})
export type GroupCreateRequest = z.infer<typeof GroupCreateRequest>

export const GroupUpdateRequest = z.object({
  name: z.string().min(1).max(100).optional(),
  memberIds: z.array(z.string()).optional(), // full replace when present
})
export type GroupUpdateRequest = z.infer<typeof GroupUpdateRequest>

// ---------- admin visibility-rule CRUD ----------
export const VisibilityRuleCreateRequest = z.object({
  kind: z.enum(['allow', 'deny']),
  targets: z.array(RuleTarget).min(1),
  match: ConditionGroup,
  enabled: z.boolean().default(true),
})
export type VisibilityRuleCreateRequest = z.infer<typeof VisibilityRuleCreateRequest>

export const VisibilityRuleUpdateRequest = z.object({
  kind: z.enum(['allow', 'deny']).optional(),
  targets: z.array(RuleTarget).min(1).optional(),
  match: ConditionGroup.optional(),
  enabled: z.boolean().optional(),
})
export type VisibilityRuleUpdateRequest = z.infer<typeof VisibilityRuleUpdateRequest>

// ---------- admin webhook CRUD ----------
// Each webhook is bound to an explicit target (notes: never "whatever anonymous can see").
export const WebhookBoundTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rule'), ruleId: z.string().min(1) }),
  z.object({ kind: z.literal('anonymous') }),
  z.object({ kind: z.literal('user'), userId: z.string().min(1) }),
  z.object({ kind: z.literal('group'), groupId: z.string().min(1) }),
])
export type WebhookBoundTarget = z.infer<typeof WebhookBoundTarget>

export const WebhookCreateRequest = z.object({
  url: z.string().url().refine(
    (u) => u.startsWith('http://') || u.startsWith('https://'),
    { message: 'webhook url must be http(s)' }, // z.url() admits any scheme; delivery is HTTP-only
  ),
  secret: z.string().min(8).max(512).optional(), // HMAC signing key for delivery payloads
  boundTarget: WebhookBoundTarget,
  attempts: z.number().int().min(1).max(20).default(5), // at-least-once, exponential backoff
  enabled: z.boolean().default(true),
})
export type WebhookCreateRequest = z.infer<typeof WebhookCreateRequest>

export const WebhookUpdateRequest = z.object({
  url: z.string().url().refine(
    (u) => u.startsWith('http://') || u.startsWith('https://'),
    { message: 'webhook url must be http(s)' },
  ).optional(),
  secret: z.string().min(8).max(512).nullable().optional(), // null clears the secret
  boundTarget: WebhookBoundTarget.optional(),
  attempts: z.number().int().min(1).max(20).optional(),
  enabled: z.boolean().optional(),
})
export type WebhookUpdateRequest = z.infer<typeof WebhookUpdateRequest>

// ---------- API token create ----------
export const ApiTokenCreateRequest = z.object({
  label: z.string().min(1).max(100).optional(),
  scopes: z.enum(['user', 'admin']).default('user'),
  expiresAt: z.string().datetime().nullable().optional(), // null/absent = no expiry
})
export type ApiTokenCreateRequest = z.infer<typeof ApiTokenCreateRequest>

// ---------- message release (forward = new envelope, replay = original) ----------
export const MessageReleaseRequest = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('forward'), to: z.array(z.string().email()).min(1).max(50) }),
  z.strictObject({ mode: z.literal('replay') }), // re-injects original envelope; no 'to'
])
export type MessageReleaseRequest = z.infer<typeof MessageReleaseRequest>

// ---------- admin settings (anonymous visibility + retention) ----------
export const RetentionPolicy = z.object({
  ttlSeconds: z.number().int().positive().nullable().optional(), // null/absent = keep forever
  maxCount: z.number().int().positive().nullable().optional(),   // oldest evicted first
  maxSizeBytes: z.number().int().positive().nullable().optional(),
})
export type RetentionPolicy = z.infer<typeof RetentionPolicy>

export const AdminSettingsPatch = z.object({
  anonymousVisibility: z.enum(['allow_all', 'restricted']).optional(),
  retention: RetentionPolicy.optional(),
})
export type AdminSettingsPatch = z.infer<typeof AdminSettingsPatch>

// ---------- bootstrap: setup wizard (/setup) + create-admin (env var + CLI) ----------
export const CreateAdminRequest = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8).max(500),
})
export type CreateAdminRequest = z.infer<typeof CreateAdminRequest>
export const SetupWizardRequest = CreateAdminRequest // identical payload; distinct names for routes
