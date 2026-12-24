-- Post-v1 wave: multiple inboxes / namespaces + personal webhook ownership.
--
-- namespaces: recipient domains map SMTP RCPT TO addresses to an isolated
-- message store + visibility-rule set. The 'default' namespace always exists
-- (all legacy rows/backfill go there).
-- namespace_members: grants a non-admin user access to a non-default namespace
-- (the default namespace stays open to every identity, preserving zero-config).
-- messages.namespace_id: per-namespace message store (list/search/threads/detail
-- are scoped by it).
-- visibility_rules.namespace_id: each namespace has its own rules; the seed
-- allow-all rule lives in 'default'.
-- webhooks.namespace_id + webhooks.owner_user_id: admin webhooks are scoped to
-- the namespace they were created in; NULL owner = admin/instance webhook,
-- non-NULL owner = a personal webhook that only fires for messages visible to
-- that user in the same namespace.
create table if not exists namespaces (
  id text primary key,
  slug text not null unique,
  name text not null,
  recipient_domains_json text not null default '[]',
  is_default integer not null default 0,
  created_at text not null
);

insert or ignore into namespaces (id, slug, name, recipient_domains_json, is_default, created_at)
  values ('default', 'default', 'Default', '[]', 1, '2026-01-01T00:00:00.000Z');

create table if not exists namespace_members (
  namespace_id text not null references namespaces(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  primary key (namespace_id, user_id)
);

alter table messages add column namespace_id text not null default 'default';
create index if not exists idx_messages_namespace on messages(namespace_id, received_at);

alter table visibility_rules add column namespace_id text not null default 'default';

alter table webhooks add column namespace_id text not null default 'default';
alter table webhooks add column owner_user_id text references users(id) on delete cascade;
create index if not exists idx_webhooks_namespace on webhooks(namespace_id);
create index if not exists idx_webhooks_owner on webhooks(owner_user_id);
