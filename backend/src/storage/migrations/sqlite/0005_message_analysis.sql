-- Mailpit parity (analysis wave): per-message async analysis results.
-- One row per (message_id, kind) where kind is links | compat | spam | screenshots.
-- data_json carries the report already shaped like the shared contracts
-- (LinkCheckSummary / CompatReport / SpamReport / ScreenshotReport).
-- FK ON DELETE CASCADE keeps retention hard-deletes clean (no orphan analysis).
create table if not exists message_analysis (
  message_id text not null references messages(id) on delete cascade,
  kind text not null,
  data_json text not null,
  updated_at text not null,
  primary key (message_id, kind)
);
