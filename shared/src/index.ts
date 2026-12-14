// MailCollect shared contracts. Single source of truth for API payloads,
// domain shapes and error codes. Extend in place; breaking changes go via the integrator.
import { z } from 'zod'

// ---------- error envelope ----------
export const ERROR_CODES = [
  'AUTH_REQUIRED', 'AUTH_INVALID', 'AUTH_TOKEN_EXPIRED', 'FORBIDDEN',
  'NOT_FOUND', 'CONFLICT', 'VALIDATION', 'RATE_LIMITED',
  'RULE_DENY', 'INTERNAL', 'UPSTREAM_UNAVAILABLE',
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

// ---------- identity / access ----------
export const RuleTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('anonymous') }),
  z.object({ kind: z.literal('user'), userId: z.string() }),
  z.object({ kind: z.literal('group'), groupId: z.string() }),
])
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
