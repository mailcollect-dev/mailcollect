-- PostgreSQL mirror of sqlite/0007_templates.sql.
create table if not exists message_templates (
  message_id text primary key references messages(id) on delete cascade,
  template_id text not null,
  label text not null,
  sender_domain text,
  detected_at text not null
);

create index if not exists idx_message_templates_template on message_templates(template_id);
