-- PostgreSQL mirror of sqlite/0005_message_analysis.sql.
create table if not exists message_analysis (
  message_id text not null references messages(id) on delete cascade,
  kind text not null,
  data_json text not null,
  updated_at text not null,
  primary key (message_id, kind)
);
