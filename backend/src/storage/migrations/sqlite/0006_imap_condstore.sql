-- feat/imap-server wave 2: CONDSTORE / QRESYNC (RFC 7162).
-- highestmodseq: per-mailbox 63-bit monotonic mod-sequence counter (starts at 1).
-- imap_uids gains present (membership in the mailbox view), cached flag state
-- (seen/flagged, backfilled from message_state) and per-message modseq; the
-- cache lets syncMailbox detect flag/membership changes made outside IMAP (web
-- UI / REST) and assign them a mod-sequence.
-- imap_expunged remembers expunged UIDs with their modseq so QRESYNC
-- SELECT/UID FETCH ... VANISHED can report VANISHED (EARLIER).
alter table imap_mailboxes add column highestmodseq integer not null default 1;
alter table imap_uids add column present integer not null default 1;
alter table imap_uids add column seen integer not null default 0;
alter table imap_uids add column flagged integer not null default 0;
alter table imap_uids add column modseq integer not null default 1;

update imap_uids set
  seen = coalesce((select ms.read from message_state ms
                   where ms.user_id = imap_uids.user_id and ms.message_id = imap_uids.message_id), 0),
  flagged = coalesce((select ms.starred from message_state ms
                      where ms.user_id = imap_uids.user_id and ms.message_id = imap_uids.message_id), 0);

create table if not exists imap_expunged (
  user_id text not null references users(id) on delete cascade,
  folder_id text not null references folders(id) on delete cascade,
  uid integer not null,
  modseq integer not null,
  expunged_at text not null,
  primary key (user_id, folder_id, uid)
);

create index if not exists imap_expunged_user_folder_modseq_idx on imap_expunged (user_id, folder_id, modseq);
