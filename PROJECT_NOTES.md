# MailCollect — Project Notes (Draft)

> Domain: mailcollect.dev (to be purchased)
> Status: Early ideation. Core decisions mostly locked, details still open.

---

## Core Concept

A **mail trap** for development purposes — a service that catches outgoing emails sent
by applications under development, preventing them from reaching real users while still
allowing inspection and testing.

Unlike simple mail catchers (Mailhog, Mailtrap.io), MailCollect is **multi-user,
rule-based, and designed for both solo local use and team deployments**.

---

## Licensing ✅

**MIT License** — fully open source.

---

## Deployment Model ✅

Primary target: **self-hosted via Docker**.

### Local / Zero-Config (Default)
- Single Docker container, no external dependencies
- **SQLite** as the default database — bundled, no extra container needed
- Default config: anonymous access enabled, all incoming messages visible to everyone
- Goal: `docker run`, open browser, see emails — zero admin interaction required
- The anonymous shared user's state (read/unread, folders) persists across restarts
  and is never reset — local developers should never need to touch the admin panel

### Team / Production
- Docker Compose with PostgreSQL (or other supported DB)
- Authentication required, visibility rules configured by admin

### DB Agnosticism ✅
- ORM required — no raw SQL
- Must support: **SQLite** (default) and **PostgreSQL** (production)
- MySQL/MariaDB as a bonus if the ORM makes it free
- No feature may hard-require a specific DB engine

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
- **Restrict** → sets a deny-all rule for anonymous, dismiss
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
- TBD: flag such messages in the admin view to signal "this message is invisible to
  others" — useful when there are other users on the instance, unnecessary noise
  when running solo locally. Condition: only show the flag if non-admin users exist.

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
- Multiple filters can match the same message; all matching filters run (no stop-on-match
  by default — TBD: add optional stop flag per filter?)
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

### Search ✅

Full-text search across subject, sender, recipient, and body.

- SQLite: uses **FTS5** (built-in, zero extra dependencies)
- PostgreSQL: uses **`tsvector` / `GIN` index**
- Schema must include FTS setup from day one — retrofitting is painful
- Search is scoped to messages visible to the current user (visibility rules apply)
- Searches run against an index, not raw message content — index updated on ingest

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
- Webhook firing is scoped by visibility rules — a webhook only fires for messages
  that would be visible under the configured rule context
- Delivery log visible in admin dashboard (status, response code, timestamp)

### REST API ✅

The primary interface between the Nuxt frontend and the backend — also a first-class
public API for programmatic access and CI/CD integration.

- All webmail and admin operations go through the same REST API (no private back-channel)
- Authenticated via JWT (session) or API token (Bearer)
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
- `e` — archive (move to a designated archive folder)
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
- `mailcollect wait` — block until a matching message arrives, then print it and exit;
  accepts the same filter flags as `messages` (e.g. `--from noreply@stripe.com`,
  `--to staging@myapp.com`, `--subject "Welcome"`)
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
- Purge job (cron inside container) handles cleanup when TTL is set
- Hard delete of message + all associated per-user state

---

## Real-Time Updates ✅

- WebSocket push for live message arrival in the webmail client
- **In-process pub/sub** — no Redis or external broker
- When the SMTP server receives a message, it publishes an event internally; the
  WebSocket handler picks it up and pushes to connected clients
- Simple EventEmitter or a tiny in-process bus is sufficient
- Revisit if horizontal scaling ever becomes a requirement (it won't be for v1)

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
- High implementation complexity — plan for a dedicated milestone
- Libraries: `imapflow`, or a custom server using `node-imap-server`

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
- Attachments stored separately from message body in the DB / filesystem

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

Sandboxed JavaScript snippet as a rule condition, for cases the condition group
builder cannot express.

- `(message) => message.headers['X-Tenant-ID'] === process.env.TENANT`
- Runs in a secure sandbox (e.g. `vm2` or a Worker thread with resource limits)
- Available as an additional condition type alongside the visual builder
- Power-user feature; documented clearly as advanced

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

*Last updated: 2026-05-15*

---

## Repository Structure ✅

### 1. Main monorepo — `mailcollect/mailcollect`
```
/
├── backend/       # HTTP API + SMTP ingestion server (Node.js / Fastify)
├── app/           # Webmail client + admin UI (Nuxt)
└── docs/          # Project documentation (VitePress or plain markdown)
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
  - `@fastify/jwt` — stateless auth for API
  - `@fastify/websocket` — live message push (wraps `ws`)
  - `@fastify/cors`, `@fastify/rate-limit` — standard concerns
  - JSON schema validation built-in (ajv) — input validation on all routes
  - Plugin system for clean auth/ACL decorators on routes
- **smtp-server** (nodemailer ecosystem) — SMTP ingestion, runs as a separate TCP
  server in the same Node process, started/stopped via Fastify lifecycle hooks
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
| MySQL/MariaDB | Bonus if Drizzle supports it without extra effort |

---

## Open Questions

- [x] Rule UI: condition groups (visual AND/OR groups, no expression language)
- [ ] Admin flag for "no-rule" messages: show only when non-admin users exist? Always? TBD.
- [ ] IMAP: target version?
- [x] First admin bootstrap: env variable (first-run seed) + setup wizard (/setup) + CLI — all three implemented
- [ ] MySQL/MariaDB: explicitly support or leave as community contribution?

---

*Last updated: 2026-05-15*
