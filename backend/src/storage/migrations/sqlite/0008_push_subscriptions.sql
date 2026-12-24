-- Full Web Push (future item): per-user browser push subscriptions stored
-- server-side. Each subscription carries its own criteria (all new visible
-- messages, or only messages matching fromContains/subjectContains).
create table if not exists push_subscriptions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criteria_json text not null default '{"mode":"all"}',
  created_at text not null
);

create index if not exists idx_push_subscriptions_user on push_subscriptions(user_id);
