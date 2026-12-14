# MailCollect — Project Notes (Draft)

> Domain: mailcollect.dev (to be purchased)
> Status: Reviewed 2026-12-14. Core and secondary decisions locked; open items are
> listed in Open Questions. Spec is implementation-ready.

---

## Core Concept

A **mail trap** for development purposes — a service that catches outgoing emails sent
by applications under development, preventing them from reaching real users while still
allowing inspection and testing.

Unlike simple mail catchers (Mailhog, Mailtrap.io), MailCollect is **multi-user,
rule-based, and designed for both solo local use and team deployments**.

### Competitive Position (checked 2026-12)
The self-hosted incumbent is **Mailpit** (MIT, ~11k stars, single static binary — the
default catcher in Laravel Sail/DDEV), and it is explicitly **single-inbox**: its own
README points teams at Mailtrap. MailCollect's multi-user + rules + filters + webhooks
+ `wait` CLI niche is a genuine gap. **Decision (2026-12-14): v1 ships FULL Mailpit
feature parity** — nothing Mailpit does is left for later — on top of the multi-user
differentiation. Item-by-item spec in **Mailpit Parity Scope** below.

---

## Licensing ✅

**MIT License** — fully open source.

---

## Deployment Model ✅

Primary target: **self-hosted via Docker**.

### Local / Zero-Config (Default)
- Single Docker container, no external dependencies
- **SQLite** as the default database — bundled, no extra container needed
- Default config: anonymous access enabled. At bootstrap the instance **seeds a
  permissive `allow all → anonymous` visibility rule** so a fresh install shows every
  incoming message to unauthenticated visitors — this is what makes zero-config work
  (see Visibility Rules → Bootstrap)
- The container requires a **named volume** for the SQLite DB and the message/attachment
  store — recreating the container without it loses all data. Documented prominently.
- Goal: `docker run`, open browser, see emails — zero admin interaction required
- The anonymous shared user's state (read/unread, folders) persists across restarts
  and is never reset — local developers should never need to touch the admin panel

### Team / Production
- Docker Compose with PostgreSQL (or other supported DB)
- Authentication required, visibility rules configured by admin

### DB Agnosticism ✅
- ORM required — **no raw SQL in application code**. Engine-specific DDL (FTS5 virtual
  tables, tsvector/GIN) is allowed in migrations only, always isolated behind a single
  `SearchProvider` interface with one implementation per dialect
- Must support: **SQLite** (default) and **PostgreSQL** (production)
- MySQL/MariaDB: **explicitly deferred to community contributions** — Drizzle supports
  it, but full-text search diverges again (FULLTEXT index), so it is not free effort
- No feature may hard-require a specific DB engine
- CI runs the test suite against **both SQLite and PostgreSQL from day one** —
  dual-dialect support is a core requirement, untested PG queries are a liability

---

## User Management ✅

- **No self-signup** — only administrators can create user accounts and assign permissions
- **Anonymous access** uses a single shared identity (see below)
- Admins manage users and groups through the admin dashboard
- First admin account: three complementary bootstrap methods (all implemented)

  **1. Env variable (Docker-native, recommended for first run)**
  If `ADMIN_EMAIL` + `ADMIN_PASSWORD` are set at startup and no admin user exists yet,
  the admin is seeded automatically. Vars are ignored on subsequent restarts — safe to
  leave in `docker-compose.yml` permanently. Does nothing if an admin already exists.

  **2. Setup wizard (fallback, zero-config)**
  If no admin exists and env vars are not set, a one-time setup page is served at
  `/setup`. The route is permanently disabled once any admin account exists.

  **3. CLI command (operational, always available)**
  `mailcollect create-admin` works at any time regardless of existing users.
  Useful for adding a second admin or recovering access. Ships inside the container.

---

## Access Model ✅

### Anonymous Access — Shared Identity ✅
- All unauthenticated visitors share a single virtual `anonymous` user
- Fresh installs seed an `allow all → anonymous` visibility rule (see Visibility Rules →
  Bootstrap); the first-login admin warning is the mechanism that flips this seed to
  restricted
- Full-featured: read/unread flags, folders, soft deletion — all shared across sessions
- State is **never reset** — not on restart, not ever (unless manually cleared by admin)
- Primary use case: local developer, `docker run`, immediately working inbox with no setup
- In team deployments, admins control visibility rules or disable anonymous access

### Authenticated Access
- Full-featured, state tied to the individual user account
- Accounts created exclusively by administrators

### First-Login Admin Warning ✅
When an administrator first accesses the dashboard, a blocking prompt must appear:

> "By default, all incoming messages are visible to anonymous users.
> Do you want to keep this setting or restrict anonymous visibility?"

- **Keep** → confirm, dismiss, never shown again
- **Restrict** → disables the seeded allow-all rule (or sets a deny-all rule for
  anonymous), dismiss
- Not dismissible without an explicit choice (not a toast — a modal or dedicated step)

---

## Visibility Rules ✅

Rules determine which messages are visible to which entities.

### Matching Criteria
- Sender (`From`)
- Recipient (`To`, `Cc`, `Bcc`)
- Any header
- Subject
- Message body / content

### Visibility Targets
- Anonymous (the shared anonymous user)
- Specific named users
- Groups of users

### Conflict Resolution ✅
- **Deny wins over allow** — if any matching rule denies visibility, the message is hidden
- Explicit deny always takes precedence, regardless of rule order or specificity

### Default (No Rule Matches) ✅
- Messages with no matching rule are **visible to admins only**
- **Bootstrap seed rule**: fresh installs create a permissive `allow all → anonymous`
  rule so the zero-config local use case works out of the box; the first-login admin
  warning (see Access Model) restricts it. The no-rule default governs everything the
  seed rule does not match. This resolves the former contradiction between
  "anonymous sees everything by default" and "no-rule messages are admin-only".
- Resolved: messages matching no rule are flagged in the admin view **only when
  non-admin users exist** on the instance — useful signal on team deployments,
  zero noise when running solo locally.

### Rule Evaluation Timing ✅
- Visibility rules are evaluated **at query time**, not snapshotted at ingest: changing
  a rule immediately affects what a user sees, with no re-indexing pass needed
- Ingest-time evaluation happens only for side effects — per-user filters and webhooks
  fire as the message arrives; retroactive changes go through the explicit
  "run filters on existing messages" action (see Per-User Filters)

### Rule UI ✅
- **Condition groups** — visual builder with AND/OR logic, no typing required
- Groups are AND-ed together; conditions within a group can be ALL (AND) or ANY (OR)
- Supported operators: `contains`, `not_contains`, `equals`, `starts_with`, `ends_with`, `matches_regex`
- `matches_regex` is the power-user escape hatch — covers edge cases without a full expression language
- Header matching: "Header" is a selectable field with a sub-input for the header name (e.g. `X-Project-ID`)
- **v2 idea: JSON/YAML raw edit mode** — expose the underlying rule object directly for
  copy/paste, scripting, and power users; no parser to build since the structure is the expression

---

## Per-User Mailbox Experience ✅

Every user (including anonymous) sees messages through their own lens:

- **Folders with multi-assignment** — a message can belong to multiple folders at once;
  folders serve as labels (Gmail model); IMAP-compatible without future data changes
- **Starred** — built-in system folder (`Starred`), maps to IMAP `\Flagged`; appears
  permanently in the sidebar above user-created folders
- **Archive** — built-in system folder (`Archive`), the target of the archive
  action/shortcut (`e`); sits beside `Starred` in the sidebar
- **Per-user read/unread flag** — independent across users
- **Per-user folder assignment** — independent across users
- **Per-user soft deletion** — removes from that user's view only
- **Per-user filters** — automatic actions triggered on incoming messages (see below)
- The underlying message is shared; only the per-user state differs

### Per-User Filters ✅

Users can define personal filters that run automatically when a new message arrives
and is visible to them. Inspired by mail client filtering (Thunderbird, Apple Mail, Gmail).

**Matching:** same condition group model as visibility rules (AND/OR groups, same operators and fields)

**Available actions (can be combined):**
- Mark as read
- Move to folder (one or more folders)
- Delete (soft-delete from user's view)
- Star / flag message → adds to the built-in `Starred` folder

**Mechanics:**
- Filters run per-user, in user-defined order
- Filters are applied after visibility rules — a message must be visible to a user
  before their filters can act on it
- Multiple filters can match the same message; all matching filters run by default.
  Each filter carries an optional **stop** flag — when set, no further filters run for
  that message (Gmail-style)
- Filters are evaluated on message arrival (real-time, via the same in-process event
  that drives WebSocket push) and also available as a "run filter on existing messages"
  action for retroactive application
- v2 idea: JSON/YAML raw edit mode (same as visibility rules)

### Message Threading ✅

Messages are grouped into conversations using `In-Reply-To` and `References` headers,
matching standard email client behaviour.

- Threading is **on by default**
- Users can disable threading via a personal preference setting (shows flat message list)
- Thread grouping is purely frontend — no schema changes needed beyond storing the
  raw headers (which are stored anyway)
- Thread root is determined by the oldest message in the chain visible to the user
  (known caveat: when visibility rules hide part of a chain, the apparent root can
  differ between users — acceptable for a dev tool)

### Search ✅

Full-text search across subject, sender, recipient, and body.

- SQLite: uses **FTS5** (built-in, zero extra dependencies)
- PostgreSQL: uses **`tsvector` / `GIN` index**
- Schema must include FTS setup from day one — retrofitting is painful
- Search is scoped to messages visible to the current user (visibility rules apply)
- Searches run against an index, not raw message content — index updated on ingest
- Both engines sit behind one `SearchProvider` interface. Drizzle has **no native FTS5
  virtual-table support** (long-open upstream issue), so the SQLite index, sync triggers
  and backfill live in a dedicated hand-written migration — generated tooling like
  `drizzle-sqlite-fts` can emit it as a normal drizzle-kit migration

### API Tokens ✅

Personal access tokens for programmatic / CI access to the REST API.

- Generated per user from the user settings page
- Multiple tokens per user, each with an optional label and expiry date
- Used as Bearer tokens: `Authorization: Bearer <token>`
- Same permission scope as the user who owns the token
- Tokens are hashed in the DB (never stored in plain text)
- Admin tokens can be generated for CI pipelines that need admin-level access

### Webhooks ✅

Outbound HTTP notifications when a message arrives and matches a rule.

- Configured per-instance by admins (v1) — per-user webhooks are a v2 consideration
- Payload: message metadata + full content as JSON
- Configurable target URL, optional secret for HMAC signature verification
- Delivery: at-least-once, with retry on failure (exponential backoff, configurable attempts)
- Each webhook is bound to an **explicit target** (a visibility rule or a named user
  context) and fires only for messages visible under that bound context — never an
  implicit "whatever anonymous can see"
- Delivery log visible in admin dashboard (status, response code, timestamp)

### REST API ✅

The primary interface between the Nuxt frontend and the backend — also a first-class
public API for programmatic access and CI/CD integration.

- All webmail and admin operations go through the same REST API (no private back-channel)
- Web UI sessions use **short-TTL JWT access tokens (minutes) paired with DB-backed
  refresh tokens**: stateless request handling, but every refresh is revocable — logout,
  account disable or credential change invalidates the stored refresh chain, so a kicked
  user is really gone within minutes
- API/CI access uses personal API tokens (Bearer) — see API Tokens
- Key endpoints:
  - `GET /api/messages` — list messages (filterable by sender, recipient, subject, date)
  - `GET /api/messages/:id` — full message content + headers + attachments
  - `GET /api/messages/:id/raw` — raw MIME source
  - `DELETE /api/messages/:id` — soft-delete for current user
  - `GET /api/folders` — list user's folders
  - Webhook, rule, user, and group management under `/api/admin/`
- Versioned (`/api/v1/`) from day one

### Keyboard Shortcuts ✅

Standard mail-client shortcuts for keyboard-driven navigation.

- `j` / `k` — next / previous message
- `e` — archive (move to the built-in `Archive` system folder — see Folder Model)
- `u` — mark as unread
- `s` — star / unstar
- `#` — delete
- `g i` — go to inbox
- `?` — show shortcut cheatsheet overlay
- Shortcuts are discoverable — cheatsheet accessible at any time
- Can be disabled in user preferences for users who prefer mouse-only

### Dark Mode ✅

- Nuxt UI / Tailwind handles theming out of the box
- Follows system preference by default
- User can override (light / dark / system) via preference setting
- Preference stored in user profile (not just localStorage) so it persists across devices

### CLI Client ✅

A command-line client shipping inside the container (and as a standalone installable)
for scripting, CI pipelines, and terminal-native workflows.

**Commands:**
- `mailcollect messages` — list recent messages (filterable by sender, recipient, subject)
- `mailcollect read <id>` — print full message content to stdout
- `mailcollect wait` — **check already-stored messages first**, then block until a
  matching *new* message arrives, then print it and exit. Backlog-first is mandatory
  semantics: in CI the message usually lands before the wait call starts, and a
  new-arrivals-only design would make the command racy. Accepts the same filter flags
  as `messages` (e.g. `--from noreply@stripe.com`, `--to staging@myapp.com`,
  `--subject "Welcome"`)
- `mailcollect messages` and `wait` support `--json` for machine-readable output, so
  test suites can assert on fields instead of scraping stdout
- `mailcollect wait` exits with the message content on stdout, making it composable
  with other shell tools and trivially usable in test scripts and CI assertions
- Optional `--timeout <seconds>` flag — exit with a non-zero code if no message arrives
  in time (useful for CI where a hanging job is worse than a failed one)
- Authentication via API token (`MAILCOLLECT_TOKEN` env var or `--token` flag)
- Target instance via `MAILCOLLECT_URL` env var or `--url` flag

**v2 ideas:** `mailcollect delete <id>`, `mailcollect open <id>` (open in browser)

### Message Preview ✅

Split-panel message viewer — the main reading surface of the webmail client.

- **HTML panel** — rendered HTML email with sandboxed iframe (no external resource
  loading by default; user can opt in per-message)
- **Text panel** — plaintext version of the message
- **Raw panel** — full MIME source including all headers; monospaced, copyable
- Panel toggle is per-message, remembers last-used panel as a user preference
- Split view option: list on the left, preview on the right (toggleable, preference saved)
- External images blocked by default with a visible "Load images" prompt (standard
  mail client behaviour; relevant even in a dev tool since templates often use tracking pixels)

### Folder Model & Future IMAP Compatibility ✅
IMAP keywords (the tag equivalent) have inconsistent client support. Folders are
universally supported. Decision: folders only, but with multi-assignment — presented
visually as labels/tags in the webmail UI. When IMAP is implemented, each folder maps
directly to an IMAP mailbox, exactly as Gmail does. No data model changes needed.

---

## Message Retention ✅

- Configurable TTL via env variable / config
- **Default: keep forever**
- Optional **max message count** and **max store size** caps (oldest evicted first) —
  a noisy dev instance can fill a laptop disk long before any TTL would trigger
- Purge job (cron inside container) handles cleanup when TTL or caps are set
- Hard delete removes the DB row, the on-disk `.eml`/attachment files and all associated
  per-user state (see SMTP Ingestion & Storage)

---

## Real-Time Updates ✅

- WebSocket push for live message arrival in the webmail client
- **In-process pub/sub** — no Redis or external broker
- When the SMTP server receives a message, it publishes an event internally; the
  WebSocket handler picks it up and pushes to connected clients
- Simple EventEmitter or a tiny in-process bus is sufficient
- Revisit if horizontal scaling ever becomes a requirement (it won't be for v1)

---

## SMTP Ingestion & Storage ✅

The ingestion path is the product's core — specified explicitly before implementation.

### Ingestion
- Libraries: `smtp-server` (protocol) + **`mailparser`** (MIME parsing), both from the
  nodemailer ecosystem and actively maintained
- On receive: keep the **raw MIME stream** first (backs `/raw`, `.eml` export and future
  replay), then parse with `mailparser` for structured fields — decoded subject/from,
  body parts, attachments
- Configurable max message size and max recipients per message (reject over-limit at
  SMTP level, not after accept)
- SMTP AUTH: **open by default for local mode; AUTH required in team/production mode** —
  an unauthenticated catcher bound to `0.0.0.0:1025` is an open spam relay
- STARTTLS supported; plain dev connections allowed. The local quickstart binds SMTP and
  UI ports to `127.0.0.1` by default — never accidentally exposed on the LAN
- Duplicate `Message-ID`s are stored as separate messages (dev tools re-send the same
  logical mail constantly); no dedup by default

### Storage Layout
- Raw `.eml` files and each attachment live on the **filesystem** (content-addressed
  names under a data dir); the DB stores metadata + pointers only — SQLite is not a
  MIME blob store
- The image documents a **named volume** covering the SQLite file + data dir; losing it
  loses everything. Backup story = copy the volume, plus a `VACUUM INTO` tip for a
  consistent SQLite snapshot

### SQLite Specifics
- Driver: `better-sqlite3` (Drizzle-supported) with **WAL journal mode and
  `busy_timeout` set at startup** — one process doing SMTP writes while HTTP handlers
  read hits default-locking pain otherwise

### Operations
- `GET /healthz` liveness endpoint
- Optional Prometheus metrics endpoint (`/metrics`): messages received, store size,
  webhook queue depth — off by default
- Structured JSON logs via pino (Fastify's native logger)
- **Single-process constraint is explicit**: in-process pub/sub means one container,
  no replicas — a documented product boundary, not an accident
- Retention purge + webhook retries run inside the same process (see Message Retention)

### Security Baseline
- Passwords hashed with argon2id
- Session cookies: SameSite + Secure when TLS is on; CSRF protection on
  cookie-authenticated state-changing routes (Bearer routes exempt)
- Rendered HTML emails: sandboxed iframe + strict CSP, no external resources
  (already specced in Message Preview)
- Audit log for admin-level actions (user/rule/group changes, forwards) — who, when,
  what, not just forwarding

---

## Mailpit Parity Scope — v1 ✅

Full feature parity with Mailpit is v1 scope. Heavy analysis extras run as **optional
sidecars behind Docker Compose profiles**, so the single-container, zero-config local
story is unchanged: features that need a sidecar simply degrade (greyed-out panel,
"renderer not configured") when it is absent.

### Already covered by existing v1 sections
| Mailpit feature | MailCollect equivalent |
|---|---|
| SMTP capture server | SMTP Ingestion & Storage |
| REST API + websockets + live UI | REST API, Real-Time Updates |
| Web UI with advanced mail search | Search (FTS5/tsvector — stronger than Mailpit's SQL search) |
| Webhook on receipt | Webhooks (with rule-target binding — richer) |
| Message tagging | Folders-as-labels |
| Automatic message pruning | Retention (TTL + count/size caps) |
| Prometheus metrics | Operations (off by default) |

### New v1 items — spec

**HTTPS / TLS**
- Web UI TLS via mounted cert + env vars; SMTP keeps one port with opportunistic
  **STARTTLS**, same cert mount (implicit-TLS 465-style port trivially added later if
  requested) — *default adopted in review*

**Message release: Forward + Replay** (promoted from Future)
- Shared outbound SMTP relay config, **off by default**; optional recipient allowlist
  (Mailpit-style guard against a dev instance being used to mail real customers)
- Forward (new envelope) and Replay (re-inject original) as per-message actions;
  every release audit-logged (who, when, to where)

**POP3 server** (promoted from Future)
- Read-only pull of the user's messages; POP3 has no folders — Inbox-only in v1
  (one-POP3-mailbox-per-folder as a config option later)
- Per-user POP3 credentials + shared anonymous credential; localhost by default,
  credentials required in team mode. Full IMAP stays a later milestone.

**Attachment previews** (promoted from Future)
- Inline image previews, browser-native PDF viewer, attachment list (name, size,
  MIME), per-attachment download, download-all-as-zip. Storage already specced
  (filesystem); this is rendering only.

**Browser notifications (lite)**
- Notification API on WebSocket arrival, per-browser opt-in, sender + subject,
  click-to-open. Full Web Push (service worker, backgrounded browsers) stays v2.

**Link Check**
- On ingest (async, off the critical path): extract links from HTML + text parts,
  fetch each (status code, redirect chain, malformed/truncated URLs — the classic
  broken-template-link bug), summary panel in message detail
- Per-instance toggle; per-message rerun button

**HTML client-compatibility scoring**
- Static analysis of the HTML/CSS feature set against a maintained email-client
  support dataset (table layouts, inline styles, unsupported CSS features);
  score + named list of at-risk features in message detail
- Pure local analysis, no sidecar, on ingest async

**Screenshots**
- Render message HTML to PNG at desktop + mobile viewports per common client
  profiles; best-effort UA/CSS caveats per profile, not a paid-lab claim
- Renderer: **headless Chromium sidecar behind a compose profile** — main image stays
  lean; screenshots disabled in UI when the sidecar is absent — *default adopted in review*

**Spam scoring**
- Engine: **Rspamd sidecar behind a compose profile** (HTTP check API; modern, fast)
  over SpamAssassin daemon or weak built-in heuristics — *default adopted in review*
- Score + individual rule hits in message detail; degrades gracefully when the
  sidecar is absent

**Chaos mode**
- Deliberate SMTP failures to exercise app retry/error handling: connection drop
  pre-DATA, tempfail (4xx) after DATA, permanent reject, slow responses;
  probability-based config; **off unless explicitly enabled**; logs the injected fault

### v1 phasing (ordering within v1 — not scope cuts)
1. **Core catcher**: ingestion → storage → data model → API/sessions → webmail read
   path → rules/filters → CLI `wait` → webhooks
2. **Parity operations**: TLS, Forward/Replay + relay, POP3, attachment previews,
   notifications, chaos mode
3. **Parity analysis**: link check, HTML compat scoring, screenshots (sidecar),
   spam scoring (sidecar)

---

## Future Implementations

Ideas captured for future versions. All considered desirable — prioritisation TBD.

---

### IMAP Protocol Support

Expose each user's virtual mailbox over IMAP so they can connect with any standard
mail client (Thunderbird, Apple Mail, Outlook, etc.).

- Each user's folders map directly to IMAP mailboxes (data model already compatible)
- Per-user flags (`\Seen`, `\Flagged`, `\Deleted`) map to existing per-user state
- Anonymous user accessible via a shared IMAP credential
- High implementation complexity — plan for a dedicated milestone; the POP3 milestone
  above ships the read-only use case first
- Libraries: **note — `imapflow` is an IMAP *client*, not a server** (wrong tool here).
  Server-side options in Node are thin: `nodemailer/imap-server` (low-level protocol
  layer) or a custom implementation built on `mailsplit`

---

### JSON / YAML Raw Edit Mode for Rules and Filters

Expose the underlying rule and filter objects as editable JSON or YAML directly in
the UI, as an alternative to the visual condition group builder.

- Power users and teams can manage rules as code, copy/paste between instances,
  store in version control, and automate via the API
- No parser to build — the data structure is already the rule representation
- Toggle between visual builder and raw edit within the same UI
- Applies to both visibility rules (admin) and per-user filters

---

### Per-User Webhooks

Extend the v1 admin-level webhook system to allow individual users to configure
their own outbound webhooks.

- Scoped to messages visible to that user
- Same payload format and HMAC signing as admin webhooks
- Useful for personal CI workflows without requiring admin involvement

---

### Multiple Inboxes / Namespaces

Multiple isolated "projects" within a single MailCollect instance.

- Different SMTP ports or recipient domains map to separate namespaces
- Each namespace has its own message store, rules, and user access
- Useful for agencies or teams running multiple client projects simultaneously
- Namespaces manageable from the admin dashboard
- API and webhooks scoped per namespace

---

### Message Forwarding

Forward a trapped message to a real email address, delivering it as if it had never
been caught.

- Requires optional outbound SMTP configuration (off by default)
- Available per-message via a button in the message preview
- Useful when a specific test email genuinely needs to reach a real inbox
- Forward action logged per-message (who forwarded it, when, to where)

---

### Message Replay

Re-send a trapped message through a configured real SMTP relay, replaying it into
the actual delivery pipeline.

- Distinct from forwarding: replay re-injects the original message rather than
  creating a new one with a new `From`
- Useful for debugging delivery issues — catch, inspect, then release
- Requires outbound SMTP config (shared with forwarding feature)

---

### Attachment Preview

Richer handling of message attachments beyond download links.

- Inline image preview within the message preview panel
- PDF preview (browser-native)
- Download individual attachments
- List all attachments with filename, size, and MIME type in a dedicated panel
- Attachment *storage* is already decided (filesystem + DB metadata, see SMTP Ingestion
  & Storage) — this milestone is purely about rendering and previews

---

### Per-User Browser Push Notifications

Native OS / browser notifications when new messages arrive.

- Uses the Web Push API — works even when the tab is in the background
- User opts in per browser session (respects browser permission model)
- Notification shows sender, subject, and a click-to-open action
- Configurable per user: all messages, or only messages matching certain criteria

---

### Email Diff

Side-by-side comparison of two messages.

- Select any two messages and diff them (subject, body, headers)
- Particularly useful when iterating on email templates: send v1, send v2, diff them
- HTML diff highlights changed text inline; raw diff shows header changes
- Accessible from the message list (select two → compare) or from within a thread

---

### Template Detection

Automatically group messages that appear to originate from the same template.

- Heuristic: same sender domain + similar structure + variable content regions
- Groups displayed as a collapsed set in the message list, expandable
- Useful during template development where dozens of near-identical emails are sent
- Detection runs asynchronously post-ingest, not on the critical path

---

### DKIM / SPF / DMARC Inspection

~~Removed from consideration.~~

SPF, DKIM, and DMARC are evaluated by the **receiving** mail server during real SMTP
delivery — the results are written into `Authentication-Results` headers by that server.
Since MailCollect acts as the receiving server and accepts everything unconditionally,
these checks are never performed and the headers won't be present. Displaying them would
be meaningless or misleading. This is not a MailCollect use case — developers who need
to verify email authentication should use a tool like mail-tester.com or send to a real
inbox and inspect the received headers there.

---

### Spam Score Display

Surface a deliverability score for each message.

- Run incoming messages through SpamAssassin-compatible heuristics
- Display score and individual rule hits in the message detail view
- Helps developers verify their emails won't be filtered before sending to real users
- Could be implemented as an optional plugin (SpamAssassin via socket, or a pure-JS
  heuristic library) to avoid making it a hard container dependency

---

### Scriptable Rules

~~Removed from consideration.~~

Sandboxed user-supplied JavaScript is a security liability with no clean answer in Node:
`vm2` is deprecated/unmaintained with known escape CVEs, and QuickJS/Worker sandboxes are
real ongoing maintenance effort. The `matches_regex` operator plus JSON/YAML raw edit
mode already cover the realistic cases. Reconsider only if users demonstrably hit the
wall — and then with QuickJS, never `vm`.

---

### Extended CLI Commands

Additional commands beyond the v1 `messages`, `read`, and `wait` set.

- `mailcollect delete <id>` — soft-delete a message for the authenticated user
- `mailcollect open <id>` — open a message in the default browser
- `mailcollect folders` — list folders
- `mailcollect move <id> <folder>` — move message to a folder
- `mailcollect export <id>` — export message as `.eml` file
- `mailcollect watch` — like `wait` but continuous; streams new messages to stdout
  as they arrive (useful for long-running test sessions)

---

### Browser Extension

A companion browser extension for developers.

- Badge on the extension icon showing count of new trapped messages
- Click to open the MailCollect webmail in a new tab
- Highlight form fields or buttons on the current page that are known to trigger emails
  (based on URL pattern matching configured by the user)
- Optional: inline notification when a new message arrives matching a configured filter
- Available for Chrome / Firefox

---

## Repository Structure ✅

### 1. Main monorepo — `mailcollect/mailcollect`
```
/
├── backend/       # HTTP API + SMTP ingestion server (Node.js / Fastify)
├── app/           # Webmail client + admin UI (Nuxt)
└── docs/          # Project documentation (VitePress)
```
- `pnpm workspaces` for package management
- Shared TypeScript types between `backend/` and `app/`
- Single PR covers full-stack changes

### 2. Website — `mailcollect/website`
- Separate repo: landing/marketing site (Nuxt)
- Independent deployment lifecycle

---

## Tech Stack ✅

### Frontend — Nuxt + Nuxt UI / Tailwind
Both the webmail+admin app (monorepo) and the website (separate repo).

### Backend — Node.js + Fastify
- **Fastify**: HTTP API framework
  - `@fastify/jwt` — short-TTL access tokens paired with DB-backed, revocable refresh
    tokens (see REST API → auth)
  - `@fastify/websocket` — live message push (wraps `ws`)
  - `@fastify/cors`, `@fastify/rate-limit` — standard concerns
  - JSON schema validation built-in (ajv) — input validation on all routes
  - Plugin system for clean auth/ACL decorators on routes
- **smtp-server** (nodemailer ecosystem) — SMTP ingestion, runs as a separate TCP
  server in the same Node process, started/stopped via Fastify lifecycle hooks
- **mailparser** (nodemailer ecosystem) — MIME parsing on ingest: decoded headers,
  body parts, attachments (see SMTP Ingestion & Storage)
- In-process EventEmitter for pub/sub between SMTP server and WebSocket push

### ORM — Drizzle ✅
- Lightweight, SQL-close, excellent SQLite + PostgreSQL support
- Strong TypeScript types
- Schema migrations handled by Drizzle Kit

### Database
| Engine | Role |
|---|---|
| **SQLite** | Default — ships inside Docker container, zero config |
| **PostgreSQL** | Recommended for production / team deployments |
| SQLite driver | `better-sqlite3` + **WAL mode** (see SMTP Ingestion & Storage) |
| MySQL/MariaDB | Deferred to community contributions (FTS differs again — not free) |

---

## Open Questions

- [x] Rule UI: condition groups (visual AND/OR groups, no expression language)
- [x] First admin bootstrap: env variable (first-run seed) + setup wizard (/setup) + CLI — all three implemented
- [x] Default-visibility contradiction: resolved by the **bootstrap seed rule**
  (allow-all → anonymous, flipped by the first-admin modal)
- [x] "No-rule" message flag: shown only when non-admin users exist on the instance
- [x] MySQL/MariaDB: deferred to community contributions
- [x] Session model: short-TTL JWT + DB-backed revocable refresh tokens
- [x] Raw messages/attachments: filesystem volume + DB metadata (volume documented)
- [x] Scriptable Rules: removed (regex + YAML raw mode cover it)
- [x] Filter stop flag: added, per filter
- [x] Docs tooling: VitePress
- [ ] IMAP target version — POP3 milestone agreed as the lighter step first
- [ ] Mailpit-parity table stakes (link check, screenshots, chaos mode): which, if any,
      make it into v1 vs. fast-follow

---

*Last updated: 2026-12-14 — review pass; decisions locked via interactive session.
Baseline (2026-05-15, drafted with a previous LLM) preserved in git history: commit 905d21d.*
