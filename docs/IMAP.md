# IMAP support

MailCollect exposes each user's mailbox over IMAP4rev1 so standard mail clients
(Thunderbird, Apple Mail, Outlook, mutt, imapflow) can read and manage captured
mail next to the webmail/UI/CLI. The server lives in `backend/src/imap/` and
starts alongside HTTP, SMTP and POP3; it is additive and disableable.

```
backend/src/imap/
  config.ts     env parsing (IMAP_* variables)
  utf7.ts       modified UTF-7 mailbox names (RFC 3501 §5.1.3)
  parser.ts     command tokenizer (atoms, quoted strings, lists, BODY sections, literals)
  mime.ts       MIME tree, BODYSTRUCTURE / ENVELOPE, BODY[section] slicing
  mailbox.ts    UID space, flags, folder operations, APPEND (backed by storage/)
  server.ts     node:net / node:tls listener, session state machine, commands, IDLE
```

## Connecting a client

| Setting | Value |
|---|---|
| Host | `IMAP_HOST` (default `127.0.0.1`) |
| Port | `IMAP_PORT` (default `1143`, plaintext) · `IMAP_TLS_PORT` (default `1993`, implicit TLS — active only with `IMAP_TLS_CERT` + `IMAP_TLS_KEY`) |
| Security | plaintext on loopback, or implicit TLS (IMAPS) with a PEM certificate; STARTTLS is **not** implemented |
| Username | the account email (case-insensitive) or `anonymous` for the shared anonymous identity |
| Password | the account password; for `anonymous`, the `IMAP_ANONYMOUS_PASSWORD` env value |
| Auth mechanisms | `LOGIN`, `AUTHENTICATE PLAIN` (with SASL-IR) |

Environment variables (all optional, read from `process.env` in the listener,
same fallback pattern as `POP3_*`):

| Variable | Default | Purpose |
|---|---|---|
| `IMAP_PORT` | **1143** | plaintext listener; `0` disables IMAP entirely |
| `IMAP_HOST` | **127.0.0.1** | bind address |
| `IMAP_TLS_PORT` | **1993** | implicit-TLS listener; only starts when `IMAP_TLS_CERT` and `IMAP_TLS_KEY` are set; `0` disables it |
| `IMAP_TLS_CERT` / `IMAP_TLS_KEY` | *(unset)* | PEM paths for the implicit-TLS listener |
| `IMAP_TIMEOUT_MIN` | **30** | idle timeout in minutes (RFC 3501 requires ≥ 30) |
| `IMAP_MAX_CONNECTIONS` | **64** | concurrent session cap (excess connections get `* BYE`) |
| `IMAP_MAX_MESSAGE_SIZE` | **`MAX_MESSAGE_SIZE` or 10485760** | APPEND literal cap; larger literals get `NO [TOOBIG]` and the connection closes |
| `IMAP_ANONYMOUS_PASSWORD` | *(unset = anonymous login disabled)* | shared credential for username `anonymous` (PROJECT_NOTES: shared IMAP credential) |

The listener is contained the same way POP3 is: if it cannot bind, the backend
logs an error and keeps serving HTTP/SMTP/POP3.

## Capabilities and commands

Advertised: `IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LITERAL+ UNSELECT NAMESPACE ID SASL-IR AUTH=PLAIN`.

Implemented commands:

- Any state: `CAPABILITY`, `NOOP`, `CHECK`, `LOGOUT`, `ID`
- Not authenticated: `LOGIN`, `AUTHENTICATE PLAIN`
- Authenticated: `SELECT`, `EXAMINE`, `CREATE`, `DELETE`, `RENAME`, `SUBSCRIBE`,
  `UNSUBSCRIBE`, `LIST`, `LSUB`, `STATUS`, `APPEND`, `NAMESPACE`, `IDLE`
- Selected: `FETCH`, `STORE`, `SEARCH`, `COPY`, `MOVE`, `EXPUNGE`,
  `UID FETCH/STORE/SEARCH/COPY/MOVE/EXPUNGE`, `CLOSE`, `UNSELECT`, `IDLE`
- FETCH items: `UID`, `FLAGS`, `INTERNALDATE`, `RFC822.SIZE`, `ENVELOPE`,
  `BODY`, `BODYSTRUCTURE`, `RFC822`, `RFC822.HEADER`, `RFC822.TEXT`,
  `BODY[...]` / `BODY.PEEK[...]` (including `HEADER`, `TEXT`, `MIME`,
  `HEADER.FIELDS[.NOT] (...)`, numbered parts and `<origin.count>` partials),
  plus `ALL`/`FAST`/`FULL` macros. Non-peek fetches set `\Seen`.
- SEARCH keys: `ALL`, `SEEN`/`UNSEEN`, `FLAGGED`/`UNFLAGGED`,
  `DELETED`/`UNDELETED`, `ANSWERED`/`UNANSWERED`, `DRAFT`/`UNDRAFT`,
  `RECENT`/`OLD`/`NEW`, `FROM`/`TO`/`CC`/`BCC`/`SUBJECT`, `BODY`, `TEXT`,
  `HEADER <name> <value>`, `LARGER`/`SMALLER`, `SINCE`/`BEFORE`/`ON`
  (`SENT*` map to the stored received date), `UID <set>`, sequence-set key,
  `NOT`, `OR`, parenthesized groups, optional `CHARSET UTF-8|US-ASCII`.
- Not implemented (not advertised): `CONDSTORE`/`QRESYNC`, `ESEARCH`, `SORT`,
  `THREAD`, `BINARY`, `CATENATE`, `ACL`, keywords/labels, `STARTTLS`.

## How the mailbox model maps

MailCollect's data model was designed for IMAP compatibility
(PROJECT_NOTES "Folder Model & Future IMAP Compatibility"), so most state maps
one-to-one onto existing tables:

| IMAP concept | MailCollect storage |
|---|---|
| Mailbox | a folder row (`folders`) — `INBOX`, `Starred`, `Archive` + user folders |
| Special-use | `Starred` → `\Flagged`, `Archive` → `\Archive`; `INBOX` is the wire name for the system Inbox |
| Listed messages | `MessageStore.list` visibility scoping + soft-delete exclusion; the `INBOX` view keeps the webmail archive rule (a message also assigned to `Archive` is hidden from `INBOX`) |
| `\Seen` | `message_state.read` |
| `\Flagged` | `message_state.starred` (and Starred folder membership) |
| `\Deleted` | `imap_uids.deleted` (per mailbox, shared across sessions) |
| UID / UIDVALIDITY | new `imap_uids` / `imap_mailboxes` tables (migration `0005_imap.sql`, both dialects) |
| Message source | the stored raw `.eml` via `FileStore.readRaw` |
| \Seen side effects | non-peek body fetches update `message_state` so the webmail UI agrees |

Design decisions worth knowing:

- **Folders are labels, as in the webmail.** A message appears in every
  mailbox it is assigned to (Gmail-style), so `COPY` adds a folder assignment
  and `MOVE` adds the destination assignment while removing the source one
  (plus `UID MOVE`/`MOVE` emit the expected untagged `EXPUNGE` responses). The
  `Starred` mailbox is virtual: copying/moving into it sets the `\Flagged`
  flag, moving out clears it.
- **UIDs are allocated lazily, once, and never reused.** The first time a
  message is visible in a mailbox it gets the next 32-bit UID in arrival order
  (`receivedAt`, id); `UIDVALIDITY` is created with the mailbox row and survives
  renames (the folder id is stable). Deleting a folder drops its UID map, so a
  recreated folder gets a fresh `UIDVALIDITY`. Rows for messages that leave a
  label are kept, so a message hidden by archiving and later restored keeps its
  UID.
- **`EXPUNGE` is delete-for-this-user.** It calls `MessageStore.softDelete`,
  the same thing `DELETE /messages/:id` does, so the message disappears from
  IMAP *and* from the webmail/REST view. This also resolves the POP3 DELE
  asymmetry noted by the POP3 critic in favour of durable semantics; the POP3
  listener itself is unchanged.
- **`APPEND` reuses the normal ingest pipeline** (`smtp/ingest.ingestMessage`):
  the raw message is stored content-addressed, metadata + FTS index are written,
  and `message_ingested` fires (so webhooks, filters and other IMAP sessions
  observe it). Because ingest grants Inbox membership to every identity, an
  `APPEND` to a non-INBOX mailbox removes the appender's Inbox membership and
  adds the target folder. `\Seen` / `\Flagged` flags in `APPEND` are honoured.
- **IDLE is push-based in-process.** The listener subscribes to the
  `message_ingested` bus event and refreshes a selected, idling session's
  mailbox view, emitting `* n EXISTS` / `* n RECENT`. `NOOP` performs the same
  refresh for clients without IDLE, including `EXPUNGE` notices for messages
  removed elsewhere.
- **Auth** reuses the users store + argon2 verifier (same as HTTP/POP3),
  refuses disabled accounts, and applies the same per-IP failed-login delay
  throttle as POP3 (10 free failures/minute, +250 ms per excess, capped at 3 s).
- **Anonymous** access logs in as `anonymous` with the
  `IMAP_ANONYMOUS_PASSWORD` env value (constant-time compare) and maps to the
  shared anonymous identity; without that env var anonymous login is refused.

## Limitations / deferred work

- No `STARTTLS` on the plaintext port: use the implicit TLS listener (or a TLS
  proxy). No OAuth/XOAUTH2, no CRAM-MD5/DIGEST-MD5 (PLAIN and LOGIN only).
- No keywords/labels (`PERMANENTFLAGS` lists only `\Seen \Flagged \Deleted`).
- No Drafts/Sent/Trash system mailboxes exist in MailCollect; only Inbox,
  Starred and Archive are special-use.
- No `CONDSTORE`/`QRESYNC`: each command re-synchronises the selected view
  from storage, which is fine at mail-catcher scale (the view is capped at
  10 000 messages like POP3) but is not aimed at large production mailboxes.
- `APPEND` ignores the optional client-supplied internal date (the stored
  `receivedAt` is the ingest time, consistent with SMTP captures).
- `UID COPY`/`UID MOVE` return `COPYUID`; plain (non-UID) `COPY`/`MOVE` omit it.
- POP3's view-scoped DELE registry is intentionally left as-is on this branch;
  `EXPUNGE` is the durable delete path (see docs/reports/critic-pop3/REPORT.md).

## Verification

Backend suite (SQLite; PostgreSQL tables/migration mirror the same DDL):

```bash
pnpm --filter @mailcollect/backend exec vitest run src/imap
```

Covers modified UTF-7, tokenizer framing, MIME sections/BODYSTRUCTURE/ENVELOPE,
env config, greeting/capabilities, LOGIN/AUTHENTICATE PLAIN/continuation/literal
framing, anonymous login, failure throttle, LIST/LSUB/SPECIAL-USE, CREATE/
RENAME/DELETE/SUBSCRIBE errors, SELECT/EXAMINE/STATUS, archived-INBOX view, all
FETCH item shapes + `\Seen` side effects, SEARCH key matrix, STORE flag mapping
(incl. Starred mailbox sync), COPY/MOVE/COPYUID, EXPUNGE/UID EXPUNGE/CLOSE,
APPEND (+ LITERAL+, TOOBIG, non-INBOX), IDLE/NOOP live updates, pipelining,
oversized-line and connection-cap handling.

The branch was also exercised live with the real `imapflow` 2.15.2 client
against a booted backend (connect, LIST, SELECT, SEARCH, FETCH source/envelope/
parts, APPEND with uidValidity, STORE flags, COPY/MOVE COPYUID, EXPUNGE,
mailbox delete, IDLE EXISTS delivery, bad-password rejection, and an implicit
TLS session with a self-signed certificate).