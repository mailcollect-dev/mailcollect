// Logical (dialect-neutral) view of the storage schema. The SQLite and PostgreSQL Drizzle
// schemas in ./sqlite.ts and ./pg.ts both satisfy these shapes, which lets every query
// builder be written once against column references instead of being duplicated per engine.
import type { Column } from 'drizzle-orm'

export interface UsersCols {
  id: Column
  email: Column
  name: Column
  role: Column
  enabled: Column
  passwordHash: Column
  createdAt: Column
}

export interface UserGroupsCols {
  id: Column
  name: Column
  createdAt: Column
}

export interface GroupMembersCols {
  groupId: Column
  userId: Column
  addedAt: Column
}

export interface RefreshSessionsCols {
  tokenId: Column
  userId: Column
  secretHash: Column
  createdAt: Column
  expiresAt: Column
  revokedAt: Column
  /** login chain id: rotation replaces only rows of one family (integ-fix2 M2) */
  family: Column
  /** tokenId this (rotated) session was replaced by — set when consumed by rotation */
  rotatedTo: Column
}

export interface ApiTokensCols {
  id: Column
  userId: Column
  label: Column
  scope: Column
  prefix: Column
  hash: Column
  createdAt: Column
  expiresAt: Column
  revokedAt: Column
  lastUsedAt: Column
}

export interface MessagesCols {
  id: Column
  receivedAt: Column
  createdAt: Column
  fromAddr: Column
  toJson: Column
  ccJson: Column
  bccJson: Column
  subject: Column
  messageId: Column
  inReplyTo: Column
  referencesJson: Column
  size: Column
  snippet: Column
  rawPath: Column
  hasAttachments: Column
  namespaceId: Column
}

export interface AttachmentsCols {
  id: Column
  messageId: Column
  path: Column
  filename: Column
  mimeType: Column
  size: Column
}

export interface MessageSearchCols {
  messageId: Column
  subject: Column
  sender: Column
  recipients: Column
  bodyText: Column
  headersJson: Column
  /** perf wave (migration 0004): raw sender text, un-normalized, for the trigram prefilter. */
  senderRaw: Column
  /** raw to/cc/bcc element texts joined by spaces (never JSON-escaped), trigram prefilter. */
  recipientsRaw: Column
}

export interface FoldersCols {
  id: Column
  userId: Column
  name: Column
  system: Column
  createdAt: Column
}

export interface MessageFoldersCols {
  userId: Column
  messageId: Column
  folderId: Column
  addedAt: Column
}

export interface MessageStateCols {
  userId: Column
  messageId: Column
  read: Column
  deleted: Column
  starred: Column
  updatedAt: Column
}

export interface VisibilityRulesCols {
  id: Column
  kind: Column
  targetsJson: Column
  matchJson: Column
  enabled: Column
  isSeed: Column
  createdAt: Column
  updatedAt: Column
  namespaceId: Column
}

export interface MessageFiltersCols {
  id: Column
  userId: Column
  sortOrder: Column
  stop: Column
  matchJson: Column
  actionsJson: Column
  createdAt: Column
}

export interface WebhooksCols {
  id: Column
  url: Column
  secret: Column
  boundTargetJson: Column
  maxAttempts: Column
  enabled: Column
  status: Column
  createdAt: Column
  updatedAt: Column
  namespaceId: Column
  ownerUserId: Column
}

export interface WebhookDeliveriesCols {
  id: Column
  webhookId: Column
  messageId: Column
  attempt: Column
  statusCode: Column
  status: Column
  error: Column
  durationMs: Column
  createdAt: Column
}

export interface AuditLogCols {
  id: Column
  actorUserId: Column
  action: Column
  targetType: Column
  targetId: Column
  detailJson: Column
  createdAt: Column
}

export interface SettingsCols {
  key: Column
  valueJson: Column
  updatedAt: Column
}

export interface MessageAnalysisCols {
  messageId: Column
  kind: Column
  dataJson: Column
  updatedAt: Column
}

export interface FilesCols {
  path: Column
  sha256: Column
  kind: Column
  size: Column
  refcount: Column
  createdAt: Column
}

/** The subset of the schema that query builders (list/search/visibility) address. */
export interface QuerySchema {
  users: UsersCols
  userGroups: UserGroupsCols
  groupMembers: GroupMembersCols
  messages: MessagesCols
  messageSearch: MessageSearchCols
  messageState: MessageStateCols
  messageFolders: MessageFoldersCols
  folders: FoldersCols
  visibilityRules: VisibilityRulesCols
}

/** The full schema, used by the store implementations. */
export interface NamespacesCols {
  id: Column
  slug: Column
  name: Column
  recipientDomainsJson: Column
  isDefault: Column
  createdAt: Column
}

export interface NamespaceMembersCols {
  namespaceId: Column
  userId: Column
}

export interface MessageTemplatesCols {
  messageId: Column
  templateId: Column
  label: Column
  senderDomain: Column
  detectedAt: Column
}

export interface PushSubscriptionsCols {
  id: Column
  userId: Column
  endpoint: Column
  p256dh: Column
  auth: Column
  criteriaJson: Column
  createdAt: Column
}

export interface StorageSchema extends QuerySchema {
  attachments: AttachmentsCols
  refreshSessions: RefreshSessionsCols
  apiTokens: ApiTokensCols
  messageFilters: MessageFiltersCols
  webhooks: WebhooksCols
  webhookDeliveries: WebhookDeliveriesCols
  auditLog: AuditLogCols
  settings: SettingsCols
  files: FilesCols
  messageAnalysis: MessageAnalysisCols
  namespaces: NamespacesCols
  namespaceMembers: NamespaceMembersCols
  messageTemplates: MessageTemplatesCols
  pushSubscriptions: PushSubscriptionsCols
}
