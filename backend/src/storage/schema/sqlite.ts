// Drizzle schema — SQLite (node:sqlite). Single logical schema, mirrored in ./pg.ts.
// Timestamps are TEXT ISO-8601 UTC in both engines (ARCHITECTURE §2: "UTC ISO-8601
// everywhere ... DB"), which keeps ordering/comparison identical across dialects.
import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  name: text('name'),
  role: text('role', { enum: ['admin', 'user'] }).notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
])

export const userGroups = sqliteTable('user_groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('user_groups_name_lower_idx').on(sql`lower(${t.name})`),
])

export const groupMembers = sqliteTable('group_members', {
  groupId: text('group_id').notNull().references(() => userGroups.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  addedAt: text('added_at').notNull(),
}, (t) => [
  index('group_members_user_idx').on(t.userId),
])

export const refreshSessions = sqliteTable('refresh_sessions', {
  tokenId: text('token_id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  secretHash: text('secret_hash').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  // integ-fix2 M2: per-chain rotation. family = login-chain id; rotatedTo marks
  // a session consumed by rotation (replay of such a token kills the chain).
  family: text('family').notNull().default(''),
  rotatedTo: text('rotated_to'),
}, (t) => [
  index('refresh_sessions_user_idx').on(t.userId),
  index('refresh_sessions_family_idx').on(t.family),
])

export const apiTokens = sqliteTable('api_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  label: text('label'),
  scope: text('scope', { enum: ['user', 'admin'] }).notNull().default('user'),
  prefix: text('prefix').notNull(),
  hash: text('hash').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at'),
  revokedAt: text('revoked_at'),
  lastUsedAt: text('last_used_at'),
}, (t) => [
  index('api_tokens_prefix_idx').on(t.prefix),
  index('api_tokens_user_idx').on(t.userId),
])

export const messages = sqliteTable('messages', {
  id: text('id').primaryKey(),
  receivedAt: text('received_at').notNull(),
  createdAt: text('created_at').notNull(),
  fromAddr: text('from_addr').notNull(),
  toJson: text('to_json').notNull().default('[]'),
  ccJson: text('cc_json').notNull().default('[]'),
  bccJson: text('bcc_json').notNull().default('[]'),
  subject: text('subject').notNull().default(''),
  messageId: text('message_id'),
  inReplyTo: text('in_reply_to'),
  referencesJson: text('references_json').notNull().default('[]'),
  size: integer('size').notNull().default(0),
  snippet: text('snippet').notNull().default(''),
  rawPath: text('raw_path').notNull(),
  hasAttachments: integer('has_attachments', { mode: 'boolean' }).notNull().default(false),
  namespaceId: text('namespace_id').notNull().default('default'),
}, (t) => [
  index('messages_received_at_idx').on(t.receivedAt, t.id),
  index('messages_namespace_idx').on(t.namespaceId, t.receivedAt),
  index('messages_message_id_idx').on(t.messageId),
  index('messages_from_idx').on(t.fromAddr),
])

export const attachments = sqliteTable('attachments', {
  id: text('id').primaryKey(),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull().default(0),
}, (t) => [
  index('attachments_message_idx').on(t.messageId),
])

export const messageSearch = sqliteTable('message_search', {
  messageId: text('message_id').primaryKey().references(() => messages.id, { onDelete: 'cascade' }),
  subject: text('subject').notNull().default(''),
  sender: text('sender').notNull().default(''),
  recipients: text('recipients').notNull().default(''),
  bodyText: text('body').notNull().default(''),
  headersJson: text('headers_json').notNull().default('{}'),
  // perf wave (migration 0004): raw texts backing the trigram substring prefilter in
  // list()?query= — sender/recipients above are normalized (punctuation folded away)
  // and cannot serve as a substring superset; these mirror the message values verbatim.
  senderRaw: text('sender_raw').notNull().default(''),
  recipientsRaw: text('recipients_raw').notNull().default(''),
})

export const folders = sqliteTable('folders', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  system: integer('system', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('folders_user_name_lower_idx').on(t.userId, sql`lower(${t.name})`),
])

export const messageFolders = sqliteTable('message_folders', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  folderId: text('folder_id').notNull().references(() => folders.id, { onDelete: 'cascade' }),
  addedAt: text('added_at').notNull(),
}, (t) => [
  index('message_folders_user_folder_idx').on(t.userId, t.folderId, t.messageId),
])

export const messageState = sqliteTable('message_state', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  read: integer('read', { mode: 'boolean' }).notNull().default(false),
  deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
  starred: integer('starred', { mode: 'boolean' }).notNull().default(false),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('message_state_user_deleted_idx').on(t.userId, t.deleted),
])

export const visibilityRules = sqliteTable('visibility_rules', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['allow', 'deny'] }).notNull(),
  targetsJson: text('targets_json').notNull(),
  matchJson: text('match_json').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  isSeed: integer('is_seed', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  namespaceId: text('namespace_id').notNull().default('default'),
}, (t) => [
  index('visibility_rules_enabled_idx').on(t.enabled),
])

export const messageFilters = sqliteTable('message_filters', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  stop: integer('stop', { mode: 'boolean' }).notNull().default(false),
  matchJson: text('match_json').notNull(),
  actionsJson: text('actions_json').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('message_filters_user_idx').on(t.userId, t.sortOrder),
])

export const webhooks = sqliteTable('webhooks', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  secret: text('secret'),
  boundTargetJson: text('bound_target_json').notNull(),
  maxAttempts: integer('max_attempts').notNull().default(5),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  namespaceId: text('namespace_id').notNull().default('default'),
  ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
})

export const webhookDeliveries = sqliteTable('webhook_deliveries', {
  id: text('id').primaryKey(),
  webhookId: text('webhook_id').notNull().references(() => webhooks.id, { onDelete: 'cascade' }),
  messageId: text('message_id').references(() => messages.id, { onDelete: 'cascade' }),
  attempt: integer('attempt').notNull().default(1),
  statusCode: integer('status_code'),
  status: text('status').notNull(),
  error: text('error'),
  durationMs: integer('duration_ms'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('webhook_deliveries_webhook_idx').on(t.webhookId, t.createdAt),
])

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  detailJson: text('detail_json'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('audit_log_created_idx').on(t.createdAt, t.id),
])

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const messageAnalysis = sqliteTable('message_analysis', {
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  dataJson: text('data_json').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  primaryKey({ columns: [t.messageId, t.kind] }),
])

export const files = sqliteTable('files', {
  path: text('path').primaryKey(),
  sha256: text('sha256').notNull(),
  kind: text('kind', { enum: ['raw', 'attachment'] }).notNull(),
  size: integer('size').notNull().default(0),
  refcount: integer('refcount').notNull().default(1),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('files_sha_idx').on(t.sha256),
])

export const namespaces = sqliteTable('namespaces', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  recipientDomainsJson: text('recipient_domains_json').notNull().default('[]'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
})

export const namespaceMembers = sqliteTable('namespace_members', {
  namespaceId: text('namespace_id').notNull().references(() => namespaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.namespaceId, t.userId] }),
])

export const messageTemplates = sqliteTable('message_templates', {
  messageId: text('message_id').primaryKey().references(() => messages.id, { onDelete: 'cascade' }),
  templateId: text('template_id').notNull(),
  label: text('label').notNull(),
  senderDomain: text('sender_domain'),
  detectedAt: text('detected_at').notNull(),
}, (t) => [
  index('message_templates_template_idx').on(t.templateId),
])

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  criteriaJson: text('criteria_json').notNull().default('{"mode":"all"}'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('push_subscriptions_user_idx').on(t.userId),
])

export const schema = {
  users, userGroups, groupMembers, refreshSessions, apiTokens, messages, attachments,
  messageSearch, messageAnalysis, folders, messageFolders, messageState, visibilityRules, messageFilters,
  webhooks, webhookDeliveries, auditLog, settings, files, namespaces, namespaceMembers,
  messageTemplates, pushSubscriptions,
} as const
