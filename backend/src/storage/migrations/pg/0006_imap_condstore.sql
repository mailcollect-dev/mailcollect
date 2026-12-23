-- feat/imap-server wave 2: CONDSTORE / QRESYNC (RFC 7162) — mirror of sqlite/0006.
alter table imap_mailboxes add column highestmodseq integer not null default 1;
alter table imap_uids add column present boolean not null default true;
alter table imap_uids add column seen boolean not null default false;
alter table imap_uids add column flagged boolean not null default false;
alter table imap_uids add column modseq integer not null default 1;

update imap_uids set
  seen = coalesce((select ms.read from message_state ms
                   where ms.user_id = imap_uids.user_id and ms.message_id = imap_uids.message_id), false),
  flagged = coalesce((select ms.starred from message_state ms
                      where ms.user_id = imap_uids.user_id and ms.message_id = imap_uids.message_id), false);

create table if not exists imap_expunged (
  user_id text not null references users(id) on delete cascade,
  folder_id text not null references folders(id) on delete cascade,
  uid integer not null,
  modseq integer not null,
  expunged_at text not null,
  primary key (user_id, folder_id, uid)
);

create index if not exists imap_expunged_user_folder_modseq_idx on imap_expunged (user_id, folder_id, modseq);
