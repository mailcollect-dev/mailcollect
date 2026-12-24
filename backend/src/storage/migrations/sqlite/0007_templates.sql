-- Template detection (future item): group near-identical messages by a
-- heuristic template id computed asynchronously at ingest (sender domain +
-- normalized HTML/text structure). One row per message; delete cascades with
-- the message (retention hard delete stays clean).
create table if not exists message_templates (
  message_id text primary key references messages(id) on delete cascade,
  template_id text not null,
  label text not null,
  sender_domain text,
  detected_at text not null
);

create index if not exists idx_message_templates_template on message_templates(template_id);
