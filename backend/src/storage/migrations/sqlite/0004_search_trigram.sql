-- perf wave: substring index for the list free-text path (GET /messages?query=).
--
-- The query predicate is instr(lower(col), lower(term)) > 0 over subject / from_addr /
-- to_json elements / body — a full scan no B-tree index can serve. This migration adds an
-- FTS5 *trigram* index over raw (unnormalized) copies of exactly those texts, and
-- SqlMessageStore.list() gates a `rowid IN (messages_trig MATCH '"<term>"')` prefilter in
-- front of the OR group whenever the term is >= 3 chars (shorter terms cannot form a
-- trigram -> plain scan). MATCH on the trigram tokenizer is a case-insensitive substring
-- test, so the prefilter is a strict superset of the instr predicate: identical results,
-- scan restricted to candidate rows (bench: 2000-message search 22.6ms -> ~3ms storage).
--
-- Why new columns: message_search.sender/recipients (0002) run through normalizeWords
-- (punctuation -> space), which is LOSSY — '@external.test' or 'a.com' never appear there,
-- so those columns can't back a substring superset. sender_raw/recipients_raw mirror the
-- raw message texts; upsertSearchRow writes them alongside the normalized pair.
-- The PostgreSQL mirror (pg/0004) adds the columns only; pg keeps the seq scan (install
-- pg_trgm + GIN to go faster there).

alter table message_search add column sender_raw text not null default '';
alter table message_search add column recipients_raw text not null default '';

-- Backfill from already-stored rows BEFORE creating index/triggers so 'rebuild' below
-- picks everything up. group_concat over json_each yields the raw element texts (never
-- JSON-escaped punctuation), matching what upsertSearchRow writes at runtime.
update message_search
   set sender_raw = coalesce((select m.from_addr from messages m where m.id = message_search.message_id), ''),
       recipients_raw = trim(
         coalesce((select group_concat(el.value, ' ') from messages m, json_each(m.to_json) el where m.id = message_search.message_id), '') || ' ' ||
         coalesce((select group_concat(el.value, ' ') from messages m, json_each(m.cc_json)  el where m.id = message_search.message_id), '') || ' ' ||
         coalesce((select group_concat(el.value, ' ') from messages m, json_each(m.bcc_json) el where m.id = message_search.message_id), '')
       );

create virtual table if not exists messages_trig using fts5(
  subject,
  sender_raw,
  recipients_raw,
  body,
  content='message_search',
  content_rowid='rowid',
  tokenize='trigram case_sensitive 0'
);

insert into messages_trig(messages_trig) values('rebuild');

-- Parallel to the messages_fts triggers from 0002 (separate triggers: SQLite allows
-- multiple per event; each index stays independently droppable).
create trigger if not exists message_search_trig_ai after insert on message_search begin
  insert into messages_trig(rowid, subject, sender_raw, recipients_raw, body)
  values (new.rowid, new.subject, new.sender_raw, new.recipients_raw, new.body);
end;

create trigger if not exists message_search_trig_ad after delete on message_search begin
  insert into messages_trig(messages_trig, rowid, subject, sender_raw, recipients_raw, body)
  values ('delete', old.rowid, old.subject, old.sender_raw, old.recipients_raw, old.body);
end;

create trigger if not exists message_search_trig_au after update on message_search begin
  insert into messages_trig(messages_trig, rowid, subject, sender_raw, recipients_raw, body)
  values ('delete', old.rowid, old.subject, old.sender_raw, old.recipients_raw, old.body);
  insert into messages_trig(rowid, subject, sender_raw, recipients_raw, body)
  values (new.rowid, new.subject, new.sender_raw, new.recipients_raw, new.body);
end;
