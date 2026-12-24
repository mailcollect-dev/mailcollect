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
  mailbox.ts    UID space, mod-seq reconciliation (CONDSTORE/QRESYNC), flags,
                folder operations, APPEND (backed by storage/)
  server.ts     node:net / node:tls listener, session state machine, commands, IDLE
```

## Connecting a client

| Setting | Value |
|---|---|
| Host | `IMAP_HOST` (default `127.0.0.1`) |
| Port | `IMAP_PORT` (default `1143`, plaintext) · `IMAP_TLS_PORT` (default `1993`, implicit TLS — active only with `IMAP_TLS_CERT` + `IMAP_TLS_KEY`) |
| Security | STARTTLS on the plaintext port (default when `IMAP_TLS_CERT`/`IMAP_TLS_KEY` are set; auth is refused with `LOGINDISABLED` until upgraded; `IMAP_STARTTLS=0` keeps plaintext LOGIN allowed), or implicit TLS (IMAPS) on `IMAP_TLS_PORT` with the same certificate |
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
| `IMAP_TLS_CERT` / `IMAP_TLS_KEY` | *(unset)* | PEM paths for the implicit-TLS listener and STARTTLS upgrades |
| `IMAP_STARTTLS` | **enabled when cert+key are set** | Offer STARTTLS on the plaintext port (pre-TLS auth refused with `LOGINDISABLED`); set `0`/`false` to keep plaintext LOGIN open and use the cert only for IMAPS |
| `IMAP_TIMEOUT_MIN` | **30** | idle timeout in minutes (RFC 3501 requires ≥ 30) |
| `IMAP_MAX_CONNECTIONS` | **64** | concurrent session cap (excess connections get `* BYE`) |
| `IMAP_MAX_MESSAGE_SIZE` | **`MAX_MESSAGE_SIZE` or 10485760** | APPEND literal cap; larger literals get `NO [TOOBIG]` and the connection closes |
| `IMAP_ANONYMOUS_PASSWORD` | *(unset = anonymous login disabled)* | shared credential for username `anonymous` (PROJECT_NOTES: shared IMAP credential) |

The listener is contained the same way POP3 is: if it cannot bind, the backend
logs an error and keeps serving HTTP/SMTP/POP3.

## Capabilities and commands

Advertised: `IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LITERAL+ UNSELECT NAMESPACE ID SASL-IR AUTH=PLAIN ESEARCH CONDSTORE QRESYNC ENABLE SORT THREAD=REFERENCES THREAD=ORDEREDSUBJECT` — plus `STARTTLS LOGINDISABLED` on a plaintext connection before the upgrade when TLS certificates are configured.

Implemented commands:

- Any state: `CAPABILITY`, `NOOP`, `CHECK`, `LOGOUT`, `ID`, `STARTTLS` (not authenticated, plaintext only)
- Not authenticated: `LOGIN`, `AUTHENTICATE PLAIN`
- Authenticated: `SELECT`, `EXAMINE`, `CREATE`, `DELETE`, `RENAME`, `SUBSCRIBE`,
  `UNSUBSCRIBE`, `LIST`, `LSUB`, `STATUS`, `APPEND`, `NAMESPACE`, `IDLE`,
  `ENABLE`
- Selected: `FETCH`, `STORE`, `SEARCH`, `COPY`, `MOVE`, `EXPUNGE`,
  `UID FETCH/STORE/SEARCH/COPY/MOVE/EXPUNGE`, `CLOSE`, `UNSELECT`, `IDLE`
- FETCH items: `UID`, `FLAGS`, `INTERNALDATE`, `RFC822.SIZE`, `ENVELOPE`,
  `BODY`, `BODYSTRUCTURE`, `RFC822`, `RFC822.HEADER`, `RFC822.TEXT`,
  `BODY[...]` / `BODY.PEEK[...]` (including `HEADER`, `TEXT`, `MIME`,
  `HEADER.FIELDS[.NOT] (...)`, numbered parts and `<origin.count>` partials),
  `MODSEQ`, plus `ALL`/`FAST`/`FULL` macros. Non-peek fetches set `\Seen`.
- FETCH modifiers (RFC 4466): `(CHANGEDSINCE <modseq>)` and, with `ENABLE
  QRESYNC` on UID FETCH, `(CHANGEDSINCE <modseq> VANISHED)`.
- STORE modifier: `(UNCHANGEDSINCE <modseq>)` — stale messages are left
  untouched and reported via the `MODIFIED` response code.
- SEARCH keys: `ALL`, `SEEN`/`UNSEEN`, `FLAGGED`/`UNFLAGGED`,
  `DELETED`/`UNDELETED`, `ANSWERED`/`UNANSWERED`, `DRAFT`/`UNDRAFT`,
  `RECENT`/`OLD`/`NEW`, `FROM`/`TO`/`CC`/`BCC`/`SUBJECT`, `BODY`, `TEXT`,
  `HEADER <name> <value>`, `LARGER`/`SMALLER`, `SINCE`/`BEFORE`/`ON`
  (`SENT*` use the Date header when parseable, falling back to the stored
  received date), `MODSEQ [<entry-name> <shared|priv|all>] <n>`, `UID <set>`,
  sequence-set key, `NOT`, `OR`, parenthesized groups, optional `CHARSET
  UTF-8|US-ASCII`.
- SORT / THREAD (RFC 5256): `SORT (REVERSE) ARRIVAL|CC|DATE|FROM|SIZE|SUBJECT|
  TO ... UTF-8 <search keys>` → `* SORT n...`; `THREAD ORDEREDSUBJECT|
  REFERENCES UTF-8 <search keys>` → `* THREAD (...)` (nested threads, ghost
  parents for missing ancestors, base-subject extraction, Date-header ordering).
  `UID SORT` / `UID THREAD` return UIDs. Both accept the same search keys as
  SEARCH.
- Extended SEARCH (ESEARCH, RFC 4731): `SEARCH RETURN (ALL|COUNT|MIN|MAX) ...`
  → a single `* ESEARCH (TAG "..") [UID] COUNT n ...` response, including the
  `MODSEQ` result option when a `MODSEQ` criterion is used (RFC 7162 §3.1.10).
- SELECT/EXAMINE parameters: `(CONDSTORE)` and `(QRESYNC (<uidvalidity> <modseq>
  [<known-uids> [<seq-match-data>]]))`.
- `APPEND <mailbox> [(flags)] [<date-time>] {literal}` honours the optional
  RFC 3501 date-time (stored as the message's `receivedAt` / INTERNALDATE).
- Not implemented (not advertised): `BINARY`, `CATENATE`, `ACL`, keywords/
  labels, `LIST-EXTENDED`/`LIST-STATUS`, `SORT` `HEADER`/`DISPLAYFROM` keys,
  `UTF8=ACCEPT`.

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
| Mod-sequences | `imap_mailboxes.highestmodseq` + per-message `imap_uids.modseq`; cached flag state in `imap_uids`; expunged UIDs in `imap_expunged` (migration `0006_imap_condstore.sql`, both dialects) |

Design decisions worth knowing:

- **Folders are labels, as in the webmail.** A message appears in every
  mailbox it is assigned to (Gmail-style), so `COPY` adds a folder assignment
  and `MOVE` adds the destination assignment while removing the source one
  (plus `MOVE`/`UID MOVE` emit untagged `EXPUNGE` responses — or `VANISHED`
  after `ENABLE QRESYNC`). All four COPY/MOVE variants return `COPYUID`. The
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
  IMAP *and* from the webmail/REST view; the UID is remembered in
  `imap_expunged` with its mod-sequence so QRESYNC clients learn about it via
  `VANISHED (EARLIER)`. POP3 was unified with this model: `DELE` marks are
  still session-scoped (RSET restores) but `QUIT` commits them as per-user
  soft-deletes — the same state as HTTP/IMAP — so the POP3-view-only registry
  is gone (the critic-pop3 DELE asymmetry is resolved).
- **CONDSTORE / QRESYNC (RFC 7162).** Every mailbox has a monotonic
  `highestmodseq` (starts at 1) and every message row caches its seen/flagged/
  present state plus a mod-seq. `syncMailbox` reconciles that cache against the
  live view and bumps mod-sequences for changes made outside IMAP (webmail /
  REST flag or folder edits, ingest, retention) — so a client's
  `CHANGEDSINCE`/`QRESYNC` resync sees UI-made changes too, on the next
  SELECT/STATUS/NOOP/IDLE refresh. An in-message flag change that is a no-op
  ("set flag already set") does not bump the mod-seq (§3.1.11). Once a client
  issues a CONDSTORE enabling command (`ENABLE`, `SELECT (CONDSTORE)`,
  `STATUS (HIGHESTMODSEQ)`, `FETCH ... MODSEQ`/`CHANGEDSINCE`, `STORE
  ... UNCHANGEDSINCE`, `SEARCH MODSEQ`), subsequent untagged FETCH responses
  carry `UID` + `MODSEQ` and SELECT reports `HIGHESTMODSEQ`. After `ENABLE
  QRESYNC`, expunges are announced as `VANISHED` instead of `EXPUNGE`, and
  `SELECT (QRESYNC (uidvalidity modseq [known-uids [seq-match]]))` replays
  lost changes: `VANISHED (EARLIER)` for expunged UIDs, `FETCH ... FLAGS ...
  MODSEQ` for flag changes. `UNCHANGEDSINCE` stores report stale messages with
  `MODIFIED` and leave them untouched.
- **`APPEND` reuses the normal ingest pipeline** (`smtp/ingest.ingestMessage`):
  the raw message is stored content-addressed, metadata + FTS index are written,
  and `message_ingested` fires (so webhooks, filters and other IMAP sessions
  observe it). Because ingest grants Inbox membership to every identity, an
  `APPEND` to a non-INBOX mailbox removes the appender's Inbox membership and
  adds the target folder. `\Seen` / `\Flagged` flags in `APPEND` are honoured,
  and the optional date-time argument becomes the message's `receivedAt` /
  INTERNALDATE (UTC-normalised) instead of the ingest time.
- **IDLE is push-based in-process.** The listener subscribes to the
  `message_ingested` bus event and refreshes a selected, idling session's
  mailbox view, emitting `* n EXISTS` / `* n RECENT`. `NOOP` performs the same
  refresh for clients without IDLE, including `EXPUNGE`/`VANISHED` notices for
  messages removed elsewhere and — once CONDSTORE is enabled — `FETCH ... FLAGS
  ... MODSEQ` updates for flag changes made in the webmail/another session.
- **Auth** reuses the users store + argon2 verifier (same as HTTP/POP3),
  refuses disabled accounts, and applies the same per-IP failed-login delay
  throttle as POP3 (10 free failures/minute, +250 ms per excess, capped at 3 s).
- **Anonymous** access logs in as `anonymous` with the
  `IMAP_ANONYMOUS_PASSWORD` env value (constant-time compare) and maps to the
  shared anonymous identity; without that env var anonymous login is refused.
- **TLS / STARTTLS** — when `IMAP_TLS_CERT` + `IMAP_TLS_KEY` are configured the
  plaintext listener advertises `STARTTLS LOGINDISABLED` and refuses `LOGIN` /
  `AUTHENTICATE PLAIN` with `NO [PRIVACYREQUIRED]` until the client upgrades.
  The `STARTTLS` command wraps the accepted socket in a server-side `TLSSocket`
  and resets the session state (unauthenticated, selected mailbox cleared,
  buffers flushed); CAPABILITY after the upgrade drops `STARTTLS` and
  `LOGINDISABLED`. `IMAP_STARTTLS=0` (or `false`) keeps plaintext auth open so
  the certificate is used only by the implicit-TLS listener.

## Limitations / deferred work

- No OAuth/XOAUTH2, no CRAM-MD5/DIGEST-MD5 (PLAIN and LOGIN only). TLS requires
  certificate files (`IMAP_TLS_CERT`/`IMAP_TLS_KEY`); without them the plaintext
  port allows plaintext LOGIN (loopback default).
- No keywords/labels (`PERMANENTFLAGS` lists only `\Seen \Flagged \Deleted`).
- No Drafts/Sent/Trash system mailboxes exist in MailCollect; only Inbox,
  Starred and Archive are special-use.
- THREAD REFERENCES is a pragmatic variant of the RFC 5256 references algorithm:
  Message-ID/References/In-Reply-To chains with ghost nodes for missing
  ancestors; duplicate Message-IDs start separate roots. ORDEREDSUBJECT groups
  by base subject and orders by Date header then sequence. SORT supports the
  seven base RFC 5256 keys (no `HEADER`/`DISPLAYFROM`/`DISPLAYTO`).
- LIST reports `\HasNoChildren`/`\HasChildren`; nested folders use the `"/"`
  delimiter and `%` does not cross `/`. No `LIST-EXTENDED` `RETURN (STATUS ...)`
  or `SELECTED` options.
- Each command re-synchronises the selected view from storage (the view is
  capped at 10 000 messages like POP3), which is fine at mail-catcher scale but
  not aimed at large production mailboxes. Mod-seq changes caused outside IMAP
  are assigned when a sync observes them (SELECT/STATUS/NOOP/IDLE), not at the
  moment of the REST write; concurrent-write mod-seq granularity is therefore
  "as observed", which still satisfies CONDSTORE/QRESYNC correctness for
  clients.
- A message that leaves a label and later re-enters it keeps its original UID
  (Gmail-style label model), and its `imap_expunged` row is dropped when it
  reappears; a QRESYNC client that saw `VANISHED` for that UID then sees the
  same UID again in `EXISTS`. Rare (archive/unarchive while a client is
  connected) and documented rather than renumbering UIDs.
- `imap_expunged` rows are kept for the life of the mailbox (deleted with the
  folder); the table is small on a catcher (one row per expunged message).

## Verification

Backend suite (SQLite; PostgreSQL tables/migration mirror the same DDL):

```bash
pnpm --filter @mailcollect/backend exec vitest run src/imap
```

Covers modified UTF-7, tokenizer framing, MIME sections/BODYSTRUCTURE/ENVELOPE
(including nested multipart and message/rfc822 envelopes),
env config, greeting/capabilities, LOGIN/AUTHENTICATE PLAIN/continuation/literal
framing, anonymous login, failure throttle, LIST/LSUB/SPECIAL-USE, CREATE/
RENAME/DELETE/SUBSCRIBE errors, SELECT/EXAMINE/STATUS, archived-INBOX view, all
FETCH item shapes + `\Seen` side effects, SEARCH key matrix, STORE flag mapping
(incl. Starred mailbox sync), COPY/MOVE/COPYUID, EXPUNGE/UID EXPUNGE/CLOSE,
APPEND (+ LITERAL+, TOOBIG, non-INBOX), IDLE/NOOP live updates, pipelining,
oversized-line and connection-cap handling. `condstore.test.ts` adds
CONDSTORE/QRESYNC/ESEARCH: HIGHESTMODSEQ + MODSEQ fetch/STATUS, CHANGEDSINCE,
UNCHANGEDSINCE success/MODIFIED, SEARCH MODSEQ, ESEARCH RETURN options, ENABLE,
QRESYNC SELECT catch-up (VANISHED (EARLIER) + changed flags, known-uids,
seq-match data, UIDVALIDITY mismatch), UID FETCH CHANGEDSINCE VANISHED,
VANISHED-on-expunge/MOVE and COPYUID on plain COPY/MOVE. `sortthread.test.ts`
adds SORT (all seven keys, REVERSE, multi-criteria, search filters, UID SORT),
THREAD ORDEREDSUBJECT/REFERENCES (nested replies, siblings, ghosts, UID
THREAD), APPEND date-time (UTC conversion + invalid date), SENT* Date-header
semantics and LIST `\HasChildren`. `starttls.test.ts` covers STARTTLS +
LOGINDISABLED (pre-TLS auth refusal, upgrade, post-upgrade CAPABILITY, state
errors, no-cert and `starttls:false` paths) with a committed self-signed test
certificate, and the POP3 suite asserts durable soft-delete semantics.

The branch was also exercised live with the real `imapflow` 2.15.2 client
against a booted backend (STARTTLS upgrade via `doSTARTTLS`, pre-TLS
PRIVACYREQUIRED refusal, LIST, SELECT, SEARCH, FETCH source/envelope/parts,
APPEND with uidValidity and explicit internal date, STORE flags, COPY/MOVE
COPYUID, EXPUNGE, mailbox delete, IDLE EXISTS delivery, bad-password rejection,
ESEARCH COUNT/MIN/MAX/ALL, FETCH per-message modseq, conditional STORE with
UNCHANGEDSINCE (applied / stale-refused), QRESYNC reconnect with
`changedSince`+`uidValidity`, and an implicit TLS session with a self-signed
certificate).