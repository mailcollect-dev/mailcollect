-- MailCollect storage — SQLite (node:sqlite) baseline schema.
-- Engine-specific DDL is allowed in migrations only (ARCHITECTURE §4).

create table if not exists users (
  id text primary key,
  email text not null,
  name text,
  role text not null check (role in ('admin','user')),
  enabled integer not null default 1,
  password_hash text not null,
  created_at text not null
);
create unique index if not exists users_email_lower_idx on users (lower(email));

create table if not exists user_groups (
  id text primary key,
  name text not null,
  created_at text not null
);
create unique index if not exists user_groups_name_lower_idx on user_groups (lower(name));

create table if not exists group_members (
  group_id text not null references user_groups(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  added_at text not null,
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on group_members (user_id);

create table if not exists refresh_sessions (
  token_id text primary key,
  user_id text not null references users(id) on delete cascade,
  secret_hash text not null,
  created_at text not null,
  expires_at text not null,
  revoked_at text
);
create index if not exists refresh_sessions_user_idx on refresh_sessions (user_id);

create table if not exists api_tokens (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  label text,
  scope text not null default 'user' check (scope in ('user','admin')),
  prefix text not null,
  hash text not null,
  created_at text not null,
  expires_at text,
  revoked_at text,
  last_used_at text
);
create index if not exists api_tokens_prefix_idx on api_tokens (prefix);
create index if not exists api_tokens_user_idx on api_tokens (user_id);

create table if not exists messages (
  id text primary key,
  received_at text not null,
  created_at text not null,
  from_addr text not null,
  to_json text not null default '[]',
  cc_json text not null default '[]',
  bcc_json text not null default '[]',
  subject text not null default '',
  message_id text,
  in_reply_to text,
  references_json text not null default '[]',
  size integer not null default 0,
  snippet text not null default '',
  raw_path text not null,
  has_attachments integer not null default 0
);
create index if not exists messages_received_at_idx on messages (received_at desc, id desc);
create index if not exists messages_message_id_idx on messages (message_id);
create index if not exists messages_from_idx on messages (from_addr);

create table if not exists attachments (
  id text primary key,
  message_id text not null references messages(id) on delete cascade,
  path text not null,
  filename text not null,
  mime_type text not null,
  size integer not null default 0
);
create index if not exists attachments_message_idx on attachments (message_id);

-- Derived search/rule-evaluation fields: body text + parsed headers are what `body`
-- and `header(name)` conditions and full-text search run against.
create table if not exists message_search (
  message_id text primary key references messages(id) on delete cascade,
  subject text not null default '',
  sender text not null default '',
  recipients text not null default '',
  body text not null default '',
  headers_json text not null default '{}'
);

create table if not exists folders (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  name text not null,
  system integer not null default 0,
  created_at text not null
);
create unique index if not exists folders_user_name_lower_idx on folders (user_id, lower(name));

create table if not exists message_folders (
  user_id text not null references users(id) on delete cascade,
  message_id text not null references messages(id) on delete cascade,
  folder_id text not null references folders(id) on delete cascade,
  added_at text not null,
  primary key (user_id, message_id, folder_id)
);
create index if not exists message_folders_user_folder_idx on message_folders (user_id, folder_id, message_id);

create table if not exists message_state (
  user_id text not null references users(id) on delete cascade,
  message_id text not null references messages(id) on delete cascade,
  read integer not null default 0,
  deleted integer not null default 0,
  starred integer not null default 0,
  updated_at text not null,
  primary key (user_id, message_id)
);
create index if not exists message_state_user_deleted_idx on message_state (user_id, deleted);

create table if not exists visibility_rules (
  id text primary key,
  kind text not null check (kind in ('allow','deny')),
  targets_json text not null,
  match_json text not null,
  enabled integer not null default 1,
  is_seed integer not null default 0,
  created_at text not null,
  updated_at text not null
);
create index if not exists visibility_rules_enabled_idx on visibility_rules (enabled);

create table if not exists message_filters (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  sort_order integer not null default 0,
  stop integer not null default 0,
  match_json text not null,
  actions_json text not null,
  created_at text not null
);
create index if not exists message_filters_user_idx on message_filters (user_id, sort_order);

create table if not exists webhooks (
  id text primary key,
  url text not null,
  secret text,
  bound_target_json text not null,
  max_attempts integer not null default 5,
  enabled integer not null default 1,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null
);

create table if not exists webhook_deliveries (
  id text primary key,
  webhook_id text not null references webhooks(id) on delete cascade,
  message_id text references messages(id) on delete cascade,
  attempt integer not null default 1,
  status_code integer,
  status text not null,
  error text,
  duration_ms integer,
  created_at text not null
);
create index if not exists webhook_deliveries_webhook_idx on webhook_deliveries (webhook_id, created_at desc);

create table if not exists audit_log (
  id text primary key,
  actor_user_id text references users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  detail_json text,
  created_at text not null
);
create index if not exists audit_log_created_idx on audit_log (created_at desc, id desc);

create table if not exists settings (
  key text primary key,
  value_json text not null,
  updated_at text not null
);

-- Content-addressed file registry (raw .eml + attachments live on the filesystem;
-- refcounting makes duplicate content safe to share and safe to purge).
create table if not exists files (
  path text primary key,
  sha256 text not null,
  kind text not null check (kind in ('raw','attachment')),
  size integer not null default 0,
  refcount integer not null default 1,
  created_at text not null
);
create index if not exists files_sha_idx on files (sha256);
