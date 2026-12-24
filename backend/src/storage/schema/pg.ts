// Drizzle schema — PostgreSQL. Mirror of ./sqlite.ts (same table/column names).
// JSON documents live in `jsonb`, booleans in native `boolean`, and the full-text index
// is a generated `tsvector` column + GIN index (DDL mirrored in migrations/pg/).
import { sql } from 'drizzle-orm'
import {
  boolean, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex,
} from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  name: text('name'),
  role: text('role', { enum: ['admin', 'user'] }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
])

export const userGroups = pgTable('user_groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('user_groups_name_lower_idx').on(sql`lower(${t.name})`),
])

export const groupMembers = pgTable('group_members', {
  groupId: text('group_id').notNull().references(() => userGroups.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  addedAt: text('added_at').notNull(),
}, (t) => [
  index('group_members_user_idx').on(t.userId),
])

export const refreshSessions = pgTable('refresh_sessions', {
  tokenId: text('token_id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  secretHash: text('secret_hash').notNull(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  // integ-fix2 M2: per-chain rotation (see sqlite.ts comment).
  family: text('family').notNull().default(''),
  rotatedTo: text('rotated_to'),
}, (t) => [
  index('refresh_sessions_user_idx').on(t.userId),
  index('refresh_sessions_family_idx').on(t.family),
])

export const apiTokens = pgTable('api_tokens', {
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

export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  receivedAt: text('received_at').notNull(),
  createdAt: text('created_at').notNull(),
  fromAddr: text('from_addr').notNull(),
  toJson: jsonb('to_json').notNull().$type<string[]>().default(sql`'[]'::jsonb`),
  ccJson: jsonb('cc_json').notNull().$type<string[]>().default(sql`'[]'::jsonb`),
  bccJson: jsonb('bcc_json').notNull().$type<string[]>().default(sql`'[]'::jsonb`),
  subject: text('subject').notNull().default(''),
  messageId: text('message_id'),
  inReplyTo: text('in_reply_to'),
  referencesJson: jsonb('references_json').notNull().$type<string[]>().default(sql`'[]'::jsonb`),
  size: integer('size').notNull().default(0),
  snippet: text('snippet').notNull().default(''),
  rawPath: text('raw_path').notNull(),
  hasAttachments: boolean('has_attachments').notNull().default(false),
  namespaceId: text('namespace_id').notNull().default('default'),
}, (t) => [
  index('messages_received_at_idx').on(t.receivedAt, t.id),
  index('messages_namespace_idx').on(t.namespaceId, t.receivedAt),
  index('messages_message_id_idx').on(t.messageId),
  index('messages_from_idx').on(t.fromAddr),
])

export const attachments = pgTable('attachments', {
  id: text('id').primaryKey(),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  filename: text('filename').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull().default(0),
}, (t) => [
  index('attachments_message_idx').on(t.messageId),
])

export const messageSearch = pgTable('message_search', {
  messageId: text('message_id').primaryKey().references(() => messages.id, { onDelete: 'cascade' }),
  subject: text('subject').notNull().default(''),
  sender: text('sender').notNull().default(''),
  recipients: text('recipients').notNull().default(''),
  bodyText: text('body').notNull().default(''),
  headersJson: jsonb('headers_json').notNull().$type<Record<string, string>>().default(sql`'{}'::jsonb`),
  // perf wave (migration 0004 mirror): raw texts written by upsertSearchRow; only the
  // SQLite trigram index (sqlite/0004) consults them, pg keeps the seq-scan path.
  senderRaw: text('sender_raw').notNull().default(''),
  recipientsRaw: text('recipients_raw').notNull().default(''),
  /**
   * Read-only mirror of the GENERATED column created by migrations/pg/0001_init.sql
   * (`search_tsv tsvector generated always as (to_tsvector('simple', subject || sender ||
   * recipients || body)) stored`). Drizzle 0.44 has no tsvector column type, so it is
   * declared as text: it is never written through the schema, only matched against with
   * raw SQL in search.provider.ts.
   */
  searchTsv: text('search_tsv'),
}, (t) => [
  index('message_search_tsv_idx').using('gin', t.searchTsv),
])

export const folders = pgTable('folders', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  system: boolean('system').notNull().default(false),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('folders_user_name_lower_idx').on(t.userId, sql`lower(${t.name})`),
])

export const messageFolders = pgTable('message_folders', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  folderId: text('folder_id').notNull().references(() => folders.id, { onDelete: 'cascade' }),
  addedAt: text('added_at').notNull(),
}, (t) => [
  index('message_folders_user_folder_idx').on(t.userId, t.folderId, t.messageId),
])

export const messageState = pgTable('message_state', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  read: boolean('read').notNull().default(false),
  deleted: boolean('deleted').notNull().default(false),
  starred: boolean('starred').notNull().default(false),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('message_state_user_deleted_idx').on(t.userId, t.deleted),
])

export const visibilityRules = pgTable('visibility_rules', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['allow', 'deny'] }).notNull(),
  targetsJson: jsonb('targets_json').notNull(),
  matchJson: jsonb('match_json').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  isSeed: boolean('is_seed').notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  namespaceId: text('namespace_id').notNull().default('default'),
}, (t) => [
  index('visibility_rules_enabled_idx').on(t.enabled),
])

export const messageFilters = pgTable('message_filters', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull().default(0),
  stop: boolean('stop').notNull().default(false),
  matchJson: jsonb('match_json').notNull(),
  actionsJson: jsonb('actions_json').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('message_filters_user_idx').on(t.userId, t.sortOrder),
])

export const webhooks = pgTable('webhooks', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  secret: text('secret'),
  boundTargetJson: jsonb('bound_target_json').notNull(),
  maxAttempts: integer('max_attempts').notNull().default(5),
  enabled: boolean('enabled').notNull().default(true),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  namespaceId: text('namespace_id').notNull().default('default'),
  ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
})

export const webhookDeliveries = pgTable('webhook_deliveries', {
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

export const auditLog = pgTable('audit_log', {
  id: text('id').primaryKey(),
  actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  detailJson: jsonb('detail_json'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('audit_log_created_idx').on(t.createdAt, t.id),
])

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  valueJson: jsonb('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const messageAnalysis = pgTable('message_analysis', {
  messageId: text('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  dataJson: text('data_json').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  primaryKey({ columns: [t.messageId, t.kind] }),
])

export const files = pgTable('files', {
  path: text('path').primaryKey(),
  sha256: text('sha256').notNull(),
  kind: text('kind', { enum: ['raw', 'attachment'] }).notNull(),
  size: integer('size').notNull().default(0),
  refcount: integer('refcount').notNull().default(1),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('files_sha_idx').on(t.sha256),
])

export const namespaces = pgTable('namespaces', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  recipientDomainsJson: text('recipient_domains_json').notNull().default('[]'),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: text('created_at').notNull(),
})

export const namespaceMembers = pgTable('namespace_members', {
  namespaceId: text('namespace_id').notNull().references(() => namespaces.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.namespaceId, t.userId] }),
])

export const messageTemplates = pgTable('message_templates', {
  messageId: text('message_id').primaryKey().references(() => messages.id, { onDelete: 'cascade' }),
  templateId: text('template_id').notNull(),
  label: text('label').notNull(),
  senderDomain: text('sender_domain'),
  detectedAt: text('detected_at').notNull(),
}, (t) => [
  index('message_templates_template_idx').on(t.templateId),
])

export const pushSubscriptions = pgTable('push_subscriptions', {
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
