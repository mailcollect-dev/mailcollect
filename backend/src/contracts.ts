// Integrator-owned internal seams. Modules depend on these interfaces only.
import type { ConditionGroup, ErrorEnvelope, FilterAction, ListQuery,
  ListResult, MessageDetail, MessageStatePatch, VisibilityRule, WsEvent } from '@mailcollect/shared'

export interface AppEnv { NODE_ENV: string; DATA_DIR: string; DB_URL: string; SMTP_HOST: string; SMTP_PORT: number;
  HTTP_PORT: number; JWT_SECRET: string; ADMIN_EMAIL?: string; ADMIN_PASSWORD?: string;
  MAX_MESSAGE_SIZE: number; SMTP_AUTH: boolean; TZ: string;
  // integ-fix2 additions (optional so older construction sites stay valid):
  /** access-token TTL, '<n>' seconds or '<n>s|m|h|d'; default 10m (JWT_ACCESS_TTL) */
  JWT_ACCESS_TTL?: string;
  /** honor X-Forwarded-For for the login/create-admin limiter (MC_TRUST_PROXY) */
  MC_TRUST_PROXY?: boolean; }

// ---- storage ----
export interface StoredMessageMeta {
  id: string; rawPath: string; receivedAt: string // ISO-8601 UTC
  from: string; to: string[]; cc: string[]; bcc: string[]; subject: string
  messageId: string | null; inReplyTo: string | null; references: string[]
  size: number; snippet: string; attachments: { id: string; path: string; filename: string; mimeType: string; size: number }[]
  bodyText?: string                        // decoded text body (FTS + body rule conditions)
  /** decoded HTML body when the message carried a text/html part (webhook payload + analysis) */
  htmlBody?: string
  /** namespace store isolation (post-v1 namespaces; default 'default') */
  namespaceId?: string
  headers?: Record<string, string>         // decoded header record (header rule conditions)
}
export interface UserStateRow { read: boolean; deleted: boolean; starred: boolean; folderIds: string[] }
export interface UserStore {
  getUserByEmail(email: string): Promise<{ id: string; email: string; passwordHash: string; role: 'admin' | 'user'; enabled: boolean } | null>
  /** Live account lookup used by the auth layer to re-check enabled/role on every JWT request. */
  getUserById(id: string): Promise<{ id: string; role: 'admin' | 'user'; enabled: boolean } | null>
  createRefreshSession(userId: string): Promise<{ tokenId: string; secret: string }>
  validateRefreshSession(tokenId: string, secret: string): Promise<{ userId: string } | null>
  revokeAllSessions(userId: string): Promise<void>
  verifyApiToken(token: string): Promise<{ userId: string; role: 'admin' | 'user' } | null>
}
export interface MessageStore {
  insert(meta: StoredMessageMeta): Promise<void>
  getDetail(id: string): Promise<StoredMessageMeta | null>
  list(userId: string, q: ListQuery): Promise<ListResult> // visibility already applied via rules
  state(userId: string, messageId: string): Promise<UserStateRow | null>
  setState(userId: string, messageId: string, patch: MessageStatePatch): Promise<void>
  softDelete(userId: string, messageId: string): Promise<void>
  visibleTo(userId: string, messageId: string): Promise<boolean>
  /** Async analysis results (links/compat/spam/screenshots), one JSON document per kind. */
  getAnalysis(messageId: string, kind: string): Promise<{ data: unknown; updatedAt: string } | null>
  setAnalysis(messageId: string, kind: string, data: unknown): Promise<void>
  /** Template detection (post-v1): per-message template signature + visible groups. */
  setTemplate(messageId: string, sig: { templateId: string; label: string; senderDomain: string | null }): Promise<void>
  getTemplate(messageId: string): Promise<{ templateId: string; label: string; senderDomain: string | null; detectedAt: string } | null>
  countTemplateSiblings(templateId: string, namespaceId: string): Promise<number>
  /** Visibility-filtered sibling count (VH-07: hidden siblings must not leak). */
  countVisibleTemplateSiblings(userId: string, templateId: string, namespaceId: string): Promise<number>
  listTemplateGroups(userId: string, namespaceId: string): Promise<{ templateId: string; label: string; senderDomain: string | null; messageIds: string[]; count: number }[]>
}
export interface SearchProvider {
  index(meta: StoredMessageMeta): Promise<void>
  search(userId: string, term: string, limit: number, namespaceId?: string): Promise<string[]> // ordered message ids, visibility-scoped
}
export interface FolderStore { ensureSystemFolders(userId: string): Promise<void> }
export interface FileStore {
  saveRaw(messageId: string, raw: Buffer): Promise<string>          // returns stored path
  saveAttachment(messageId: string, filename: string, data: Buffer,
    mimeType: string): Promise<{ id: string; path: string; size: number }>
  readRaw(path: string): Promise<Buffer>
}

// ---- event bus ----
export type BusEvents = {
  message_ingested: { meta: StoredMessageMeta }
  state_changed: { userId: string; messageId: string }
  rule_changed: Record<string, never>
  webhook_due: { webhookId: string; meta: StoredMessageMeta }
}
export interface EventBus {
  emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): void
  on<K extends keyof BusEvents>(event: K, handler: (p: BusEvents[K]) => void | Promise<void>): void
}

// ---- rules engine (pure) ----
export interface ParsedEmail { from: string; to: string[]; cc: string[]; bcc: string[];
  subject: string; body: string; headers: Record<string, string> }
export interface RulesEngine {
  matches(group: ConditionGroup, email: ParsedEmail): boolean
  visibilityFor(message: ParsedEmail, rules: VisibilityRule[]): {
    anonymous: boolean; users: Record<string, boolean> }
  applyFilterActions(actions: FilterAction[]): void // executed by caller via MessageStore
}

// ---- realtime ----
export interface RealtimeHub { broadcast(userId: string, ev: WsEvent): void; broadcastAll(ev: WsEvent): void }

// ---- config/health ----
export interface Health { ok: boolean; checks: Record<string, 'ok' | 'degraded' | 'down'> }
