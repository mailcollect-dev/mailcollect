-- integ-fix2 M2: per-chain refresh rotation (mirror of sqlite/0003).
-- family    = login-chain id; rotation replaces only the presented session and
--             issues its successor inside the SAME family.
-- rotated_to = token that consumed this session during rotation; a replay of a
--             rotated token revokes the whole family (chain + descendants),
--             leaving other concurrent logins of the same user untouched.
alter table refresh_sessions add column family text not null default '';
alter table refresh_sessions add column rotated_to text;
create index if not exists refresh_sessions_family_idx on refresh_sessions (family);
