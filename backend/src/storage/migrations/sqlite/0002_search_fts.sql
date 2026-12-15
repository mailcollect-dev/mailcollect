-- MailCollect storage — SQLite full-text search (FTS5, zero extra dependencies).
-- External-content index over message_search, kept in sync by triggers so the
-- SearchProvider never has to write two places.

create virtual table if not exists messages_fts using fts5(
  subject,
  sender,
  recipients,
  body,
  content='message_search',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

create trigger if not exists message_search_ai after insert on message_search begin
  insert into messages_fts(rowid, subject, sender, recipients, body)
  values (new.rowid, new.subject, new.sender, new.recipients, new.body);
end;

create trigger if not exists message_search_ad after delete on message_search begin
  insert into messages_fts(messages_fts, rowid, subject, sender, recipients, body)
  values ('delete', old.rowid, old.subject, old.sender, old.recipients, old.body);
end;

create trigger if not exists message_search_au after update on message_search begin
  insert into messages_fts(messages_fts, rowid, subject, sender, recipients, body)
  values ('delete', old.rowid, old.subject, old.sender, old.recipients, old.body);
  insert into messages_fts(rowid, subject, sender, recipients, body)
  values (new.rowid, new.subject, new.sender, new.recipients, new.body);
end;
