-- perf wave mirror of sqlite/0004: adds the raw search-text columns so the single
-- upsertSearchRow statement works unchanged on both engines. PostgreSQL's list()
-- free-text path keeps its seq scan (instr/strpos over lower()); operators who want
-- an index there install the pg_trgm extension and add a GIN index per column —
-- deliberately NOT done here: CREATE EXTENSION requires privileges the app role may
-- not have, and a half-installed index is worse than none.

alter table message_search add column if not exists sender_raw text not null default '';
alter table message_search add column if not exists recipients_raw text not null default '';

update message_search
   set sender_raw = coalesce((select m.from_addr from messages m where m.id = message_search.message_id), ''),
       recipients_raw = trim(
         coalesce((select string_agg(el, ' ') from messages m, jsonb_array_elements_text(m.to_json::jsonb) el where m.id = message_search.message_id), '') || ' ' ||
         coalesce((select string_agg(el, ' ') from messages m, jsonb_array_elements_text(m.cc_json::jsonb) el where m.id = message_search.message_id), '') || ' ' ||
         coalesce((select string_agg(el, ' ') from messages m, jsonb_array_elements_text(m.bcc_json::jsonb) el where m.id = message_search.message_id), '')
       );
