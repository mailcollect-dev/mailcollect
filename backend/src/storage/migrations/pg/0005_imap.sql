-- feat/imap-server: IMAP mailbox metadata + per-folder UID space (mirror of sqlite/0005).
-- uidvalidity changes only when the mailbox row is (re)created; uids are
-- positive 32-bit integers, strictly increasing per (user, folder), never reused.
create table if not exists imap_mailboxes (
  user_id text not null references users(id) on delete cascade,
  folder_id text not null references folders(id) on delete cascade,
  uidvalidity integer not null,
  uidnext integer not null default 1,
  subscribed boolean not null default true,
  primary key (user_id, folder_id)
);

create table if not exists imap_uids (
  user_id text not null references users(id) on delete cascade,
  folder_id text not null references folders(id) on delete cascade,
  message_id text not null references messages(id) on delete cascade,
  uid integer not null,
  deleted boolean not null default false,
  created_at text not null,
  primary key (user_id, folder_id, message_id)
);

create unique index if not exists imap_uids_user_folder_uid_idx on imap_uids (user_id, folder_id, uid);
create index if not exists imap_uids_user_message_idx on imap_uids (user_id, message_id);
