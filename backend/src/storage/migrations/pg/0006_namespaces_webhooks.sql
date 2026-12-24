-- PostgreSQL mirror of sqlite/0006_namespaces_webhooks.sql.
create table if not exists namespaces (
  id text primary key,
  slug text not null unique,
  name text not null,
  recipient_domains_json text not null default '[]',
  is_default boolean not null default false,
  created_at text not null
);

insert into namespaces (id, slug, name, recipient_domains_json, is_default, created_at)
  values ('default', 'default', 'Default', '[]', true, '2026-01-01T00:00:00.000Z')
  on conflict (id) do nothing;

create table if not exists namespace_members (
  namespace_id text not null references namespaces(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  primary key (namespace_id, user_id)
);

alter table messages add column if not exists namespace_id text not null default 'default';
create index if not exists idx_messages_namespace on messages(namespace_id, received_at);

alter table visibility_rules add column if not exists namespace_id text not null default 'default';

alter table webhooks add column if not exists namespace_id text not null default 'default';
alter table webhooks add column if not exists owner_user_id text references users(id) on delete cascade;
create index if not exists idx_webhooks_namespace on webhooks(namespace_id);
create index if not exists idx_webhooks_owner on webhooks(owner_user_id);
