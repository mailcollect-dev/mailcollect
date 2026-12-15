-- MailCollect storage — PostgreSQL full-text search: GIN index over the generated
-- tsvector column declared in 0001 (SearchProvider seam implementation).

create index if not exists message_search_tsv_idx on message_search using gin (search_tsv);
