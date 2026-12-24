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

// The subset of ERROR_CODES that means "you are not (validly) authenticated".
// The cli maps these onto its network/auth exit code; naming it here keeps the
// trio from drifting apart per-package.
export const AUTH_ERROR_CODES = ['AUTH_REQUIRED', 'AUTH_INVALID', 'AUTH_TOKEN_EXPIRED'] as const
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number]

// Canonical error-code → HTTP status mapping (was duplicated as the app mock's
// ERROR_HTTP_STATUS and the harness stub's STATUS table; the stub header
// flagged this extraction for the integrator). UNSUPPORTED_MEDIA_TYPE → 415
// is the HTTP-standard value; no implementation emitted it before this export.
export const ERROR_HTTP_STATUS: Record<(typeof ERROR_CODES)[number], number> = {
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
  UNSUPPORTED_MEDIA_TYPE: 415,
}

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

// ---------- async analysis (Mailpit parity: Link Check / HTML compat / spam / screenshots) ----------
// Stored per message by the ingest-time analysis worker and served by
// GET /api/v1/messages/:id/analysis (md: analysis panels).
export const LinkCheckResult = z.object({
  url: z.string(),
  ok: z.boolean(),
  statusCode: z.number().int().nullable().optional(),
  finalUrl: z.string().nullable().optional(),
  redirects: z.array(z.string()).optional(),
  error: z.string().nullable().optional(),
  malformed: z.boolean().optional(),
})
export type LinkCheckResult = z.infer<typeof LinkCheckResult>

export const LinkCheckSummary = z.object({
  checkedAt: z.string(),
  results: z.array(LinkCheckResult),
  truncated: z.boolean().optional(),
})
export type LinkCheckSummary = z.infer<typeof LinkCheckSummary>

export const CompatFinding = z.object({
  feature: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  note: z.string(),
})
export type CompatFinding = z.infer<typeof CompatFinding>

export const CompatReport = z.object({
  scoredAt: z.string(),
  score: z.number().int().min(0).max(100),
  grade: z.enum(['A', 'B', 'C', 'D', 'F']),
  findings: z.array(CompatFinding),
})
export type CompatReport = z.infer<typeof CompatReport>

export const SpamRuleHit = z.object({
  name: z.string(),
  score: z.number().nullable(),
  description: z.string().nullable().optional(),
})
export type SpamRuleHit = z.infer<typeof SpamRuleHit>

export const SpamReport = z.object({
  checkedAt: z.string(),
  available: z.boolean(),
  score: z.number().nullable().optional(),
  action: z.string().nullable().optional(),
  rules: z.array(SpamRuleHit).optional(),
  error: z.string().nullable().optional(),
})
export type SpamReport = z.infer<typeof SpamReport>

export const ScreenshotShot = z.object({
  profile: z.string(),
  mimeType: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  dataBase64: z.string(),
})
export type ScreenshotShot = z.infer<typeof ScreenshotShot>

export const ScreenshotReport = z.object({
  capturedAt: z.string(),
  available: z.boolean(),
  shots: z.array(ScreenshotShot).optional(),
  error: z.string().nullable().optional(),
})
export type ScreenshotReport = z.infer<typeof ScreenshotReport>

export const MessageAnalysisView = z.object({
  linkCheckEnabled: z.boolean(),
  links: LinkCheckSummary.nullable(),
  compat: CompatReport.nullable(),
  spam: SpamReport.nullable(),
  screenshots: ScreenshotReport.nullable(),
  /** Template detection (future item): group id + label when computed. */
  template: z
    .object({
      detectedAt: z.string(),
      templateId: z.string(),
      senderDomain: z.string().nullable(),
      label: z.string(),
      siblingCount: z.number().int().nonnegative(),
    })
    .nullable()
    .optional(),
  capabilities: z.object({
    linkCheck: z.boolean(),
    spam: z.boolean(),
    screenshots: z.boolean(),
  }),
})
export type MessageAnalysisView = z.infer<typeof MessageAnalysisView>

export const MessageStatePatch = z.object({
  read: z.boolean().optional(),
  starred: z.boolean().optional(),
  folderIds: z.array(z.string()).optional(),
})
export type MessageStatePatch = z.infer<typeof MessageStatePatch>

// Single source for the text-search cap (cli mirrors it client-side for its
// exit-2 usage gate; harness stubs enforce it through ListQuery itself).
export const MAX_QUERY_CHARS = 300

export const ListQuery = z.object({
  query: z.string().max(MAX_QUERY_CHARS).optional(),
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

// GET /folders on the real backend wraps the list and adds a per-folder
// message count (backend/src/api/routes/folders.ts). The bare Folder[] is a
// legacy fixture-server shape only. Contract-izes what the cli's FolderItem
// used to redefine locally.
export const FolderWithCount = Folder.extend({ count: z.number().int().nonnegative().optional() })
export type FolderWithCount = z.infer<typeof FolderWithCount>
export const FolderListResponse = z.object({ items: z.array(FolderWithCount) })
export type FolderListResponse = z.infer<typeof FolderListResponse>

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
// STRICT (nits N3, same posture as AdminSettingsPatch): an unknown key on an
// admin create/edit route 422s instead of being silently dropped. `role` is an
// explicit contract field here (the mock always accepted it and the admin UI
// sends it; the backend previously ignored it — now honoured).
export const UserCreateRequest = z.strictObject({
  email: z.string().email(),
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8).max(500), // assumption: 8-char floor, notes only mandate argon2id hashing
  role: z.enum(['admin', 'user']).optional(), // default 'user'
})
export type UserCreateRequest = z.infer<typeof UserCreateRequest>

export const UserUpdateRequest = z.strictObject({
  email: z.string().email().optional(),
  name: z.string().min(1).max(100).nullable().optional(),
  role: z.enum(['admin', 'user']).optional(),
  enabled: z.boolean().optional(),
  password: z.string().min(8).max(500).optional(), // rotation; re-hashed + refresh chain revoked
})
export type UserUpdateRequest = z.infer<typeof UserUpdateRequest>

// ---------- admin group CRUD ----------
export const GroupCreateRequest = z.strictObject({
  name: z.string().min(1).max(100),
  memberIds: z.array(z.string()).default([]),
})
export type GroupCreateRequest = z.infer<typeof GroupCreateRequest>

export const GroupUpdateRequest = z.strictObject({
  name: z.string().min(1).max(100).optional(),
  memberIds: z.array(z.string()).optional(), // full replace when present
})
export type GroupUpdateRequest = z.infer<typeof GroupUpdateRequest>

// ---------- admin visibility-rule CRUD ----------
export const VisibilityRuleCreateRequest = z.strictObject({
  kind: z.enum(['allow', 'deny']),
  targets: z.array(RuleTarget).min(1),
  match: ConditionGroup,
  enabled: z.boolean().default(true),
})
export type VisibilityRuleCreateRequest = z.infer<typeof VisibilityRuleCreateRequest>

export const VisibilityRuleUpdateRequest = z.strictObject({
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

export const WebhookCreateRequest = z.strictObject({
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

export const WebhookUpdateRequest = z.strictObject({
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

// Canonical webhook RECORD as served by GET/POST/PATCH /admin/webhooks
// (integ-fix2 H3: one field name everywhere — the response field is
// `binding`; the create/update REQUEST field stays `boundTarget`).
// The secret itself is never served — only hasSecret.
export const WebhookView = z.object({
  id: z.string(),
  url: z.string(),
  binding: WebhookBoundTarget,
  hasSecret: z.boolean(),
  maxAttempts: z.number().int().min(1).max(20),
  enabled: z.boolean(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  /** Absent for admin (instance-wide) webhooks; set to the owner for personal webhooks. */
  ownerUserId: z.string().nullable().optional(),
})
export type WebhookView = z.infer<typeof WebhookView>

// Canonical POST /filters/run result (integ-fix2 L1: backend wins; mock +
// client read these counts, never an invented `applied`).
export const FiltersRunResult = z.object({
  messagesProcessed: z.number().int().nonnegative(),
  messagesChanged: z.number().int().nonnegative(),
  filtersApplied: z.number().int().nonnegative(),
})
export type FiltersRunResult = z.infer<typeof FiltersRunResult>

// Canonical GET /admin/rules/unmatched (integ-fix2 H2).
export const UnmatchedMessagesView = z.object({
  count: z.number().int().nonnegative(),
  shown: z.boolean(), // only interesting while non-admin users exist
})
export type UnmatchedMessagesView = z.infer<typeof UnmatchedMessagesView>

// Canonical GET /auth/setup-status. `proxyMode` is app-server metadata:
// true when the Nuxt nitro layer forwards to a real backend (MC_BACKEND_URL);
// the client hides mock-only affordances (login quick-fill, simulate) when set.
export const SetupStatusView = z.object({
  needsSetup: z.boolean(),
  seedAnonymousAllowEnabled: z.boolean().optional(),
  proxyMode: z.boolean().optional(),
})
export type SetupStatusView = z.infer<typeof SetupStatusView>

// ---------- API token create ----------
// Token scope is a named contract enum so the cli (and anything else) can
// validate against it instead of re-spelling the literal union.
export const TokenScope = z.enum(['user', 'admin'])
export type TokenScope = z.infer<typeof TokenScope>

export const ApiTokenCreateRequest = z.object({
  label: z.string().min(1).max(100).optional(),
  scopes: TokenScope.default('user'),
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
// STRICT on purpose (integ-fix2 H1): an unknown/flat key (e.g. retentionDays)
// must 422 at the backend instead of being silently ignored — the whole
// "UI toasts success while nothing persists" class of bugs dies here.
export const RetentionPolicy = z.strictObject({
  ttlSeconds: z.number().int().positive().nullable().optional(), // null/absent = keep forever
  maxCount: z.number().int().positive().nullable().optional(),   // oldest evicted first
  maxSizeBytes: z.number().int().positive().nullable().optional(),
})
export type RetentionPolicy = z.infer<typeof RetentionPolicy>

export const AdminSettingsPatch = z.strictObject({
  anonymousVisibility: z.enum(['allow_all', 'restricted']).optional(),
  retention: RetentionPolicy.optional(),
  /** Mailpit parity — Link Check per-instance toggle (default enabled). */
  linkCheckEnabled: z.boolean().optional(),
})
export type AdminSettingsPatch = z.infer<typeof AdminSettingsPatch>

// Canonical GET /admin/settings response (backend wins; mock must mirror it).
export const AdminSettingsView = z.object({
  anonymousVisibility: z.enum(['allow_all', 'restricted']),
  onboardingDone: z.boolean(),
  retention: z
    .object({
      ttlSeconds: z.number().int().nullable(),
      maxCount: z.number().int().nullable(),
      maxSizeBytes: z.number().int().nullable(),
    })
    .nullable(),
  linkCheckEnabled: z.boolean(),
})
export type AdminSettingsView = z.infer<typeof AdminSettingsView>

// ---------- bootstrap: setup wizard (/setup) + create-admin (env var + CLI) ----------
export const CreateAdminRequest = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(100).optional(),
  password: z.string().min(8).max(500),
})
export type CreateAdminRequest = z.infer<typeof CreateAdminRequest>
export const SetupWizardRequest = CreateAdminRequest // identical payload; distinct names for routes

// =====================================================================
// Post-v1 wave: namespaces, personal webhooks, template detection, full
// Web Push, email diff helpers.
// =====================================================================

// ---------- multiple inboxes / namespaces ----------
export const NAMESPACE_SLUG_PATTERN = '^[a-z0-9][a-z0-9-]{1,31}$'

/** Lower-cased recipient domain mapped to a namespace by SMTP RCPT TO routing. */
export const NamespaceDomain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'must be a domain like acme.test')

export const NamespaceView = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  recipientDomains: z.array(z.string()),
  isDefault: z.boolean(),
  createdAt: z.string(),
})
export type NamespaceView = z.infer<typeof NamespaceView>

export const NamespaceListResponse = z.object({ items: z.array(NamespaceView) })
export type NamespaceListResponse = z.infer<typeof NamespaceListResponse>

export const NamespaceCreateRequest = z.strictObject({
  slug: z.string().regex(new RegExp(NAMESPACE_SLUG_PATTERN)),
  name: z.string().min(1).max(80),
  recipientDomains: z.array(NamespaceDomain).max(50).default([]),
})
export type NamespaceCreateRequest = z.infer<typeof NamespaceCreateRequest>

export const NamespaceUpdateRequest = z.strictObject({
  name: z.string().min(1).max(80).optional(),
  recipientDomains: z.array(NamespaceDomain).max(50).optional(),
})
export type NamespaceUpdateRequest = z.infer<typeof NamespaceUpdateRequest>

export const NamespaceMembersView = z.object({ userIds: z.array(z.string()) })
export type NamespaceMembersView = z.infer<typeof NamespaceMembersView>

export const NamespaceMembersPutRequest = z.strictObject({ userIds: z.array(z.string()).max(500) })
export type NamespaceMembersPutRequest = z.infer<typeof NamespaceMembersPutRequest>

// ---------- template detection ----------
export const TemplateGroup = z.object({
  templateId: z.string(),
  label: z.string(),
  senderDomain: z.string().nullable(),
  messageIds: z.array(z.string()),
  count: z.number().int().min(2),
})
export type TemplateGroup = z.infer<typeof TemplateGroup>

export const TemplateListResponse = z.object({ groups: z.array(TemplateGroup) })
export type TemplateListResponse = z.infer<typeof TemplateListResponse>

// ---------- full Web Push (service worker) ----------
export const PushCriteria = z
  .object({
    mode: z.enum(['all', 'criteria']),
    fromContains: z.string().trim().max(120).optional(),
    subjectContains: z.string().trim().max(200).optional(),
  })
  .refine((c) => c.mode === 'all' || Boolean(c.fromContains || c.subjectContains), {
    message: 'criteria mode needs fromContains or subjectContains',
  })
export type PushCriteria = z.infer<typeof PushCriteria>

export const DEFAULT_PUSH_CRITERIA: PushCriteria = { mode: 'all' }

export const PushConfigView = z.object({
  enabled: z.boolean(),
  publicKey: z.string().nullable(),
  subject: z.string().nullable(),
})
export type PushConfigView = z.infer<typeof PushConfigView>

export const PushSubscribeRequest = z.strictObject({
  endpoint: z
    .string()
    .url()
    .max(2000)
    .refine((value) => {
      try {
        return new URL(value).protocol === 'https:'
      } catch {
        return false
      }
    }, 'endpoint must be an https URL'),
  keys: z.object({
    p256dh: z.string().min(16).max(500),
    auth: z.string().min(8).max(200),
  }),
  criteria: PushCriteria.optional(),
})
export type PushSubscribeRequest = z.infer<typeof PushSubscribeRequest>

export const PushUnsubscribeRequest = z.strictObject({ endpoint: z.string().min(1).max(2000) })

export const PushCriteriaPatch = z.strictObject({ criteria: PushCriteria })
export type PushCriteriaPatch = z.infer<typeof PushCriteriaPatch>
