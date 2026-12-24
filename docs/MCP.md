# MCP server (agent-facing surface) — design

> Status: **proposal, not implemented** (written 2026-12-24 against `main` @ v1.4.1).
> Source of truth for requirements stays `PROJECT_NOTES.md`; conventions from
> `ARCHITECTURE.md`; the IMAP milestone (`feat/imap-server`) is unrelated to this work.

## 1. Summary

Add a first-party **MCP (Model Context Protocol) server** so coding agents (Claude Code,
Codex, Cursor, Hermes, …) can wait for, read and inspect captured mail as typed tool
calls instead of shelling out to the CLI or hand-rolling curl.

**Recommendation:** a new `mcp/` workspace package (`@mailcollect/mcp`, bin
`mailcollect-mcp`) that speaks **stdio** to the host and the existing REST API
(`/api/v1/*`) to MailCollect, reusing the same credentials the CLI uses
(`MAILCOLLECT_BASE_URL` / `MAILCOLLECT_TOKEN` `mc_*` / `MAILCOLLECT_NAMESPACE`).
**Read-only by default**; state-changing tools only when `MAILCOLLECT_MCP_WRITE=1`.
The backend, storage, `shared/` contracts and `AppEnv` are untouched. An in-backend
Streamable-HTTP endpoint is designed as a later, optional shape (§7) and deferred.

Why now: Mailpit — the product this project tracks for parity — has **explicitly
declined** a built-in MCP server repeatedly (`axllent/mailpit#636`, `#637`, `#657`,
`#752` — the last closed 2026-10-17 as *not planned*; the maintainer points at the REST API
and an unofficial community server). Community Mailpit MCP servers exist and are
thin wrappers over its REST API, which is exactly the kind of work this repo's CLI
already proves is small. MailCollect's differentiators (real accounts, visibility
rules, per-user `mc_*` tokens, namespaces, analysis: link check / compat / spam /
screenshots / templates) have no community adapter at all.

## 2. Goals / non-goals

**Goals**

- An agent that triggered a signup / reset / checkout flow can, in one or two tool
  calls: wait for the message (backlog-first, like `mailcollect wait`), read its text
  or HTML, get its links with status codes, check HTML/client compatibility, read the
  spam score, list attachments, and fetch an attachment or a rendered screenshot.
- Same identity and visibility model as the UI/CLI: a personal API token sees exactly
  what its user sees, in the namespace it is a member of; `default` namespace works for
  zero-config anonymous installs.
- Works against `docker run mailcollect/mailcollect-all` and team deployments with no
  backend change, no new listening port, no new env var in `AppEnv`.
- One source of truth for shapes: tool inputs/outputs are derived from the zod
  contracts in `shared/`.
- Safe defaults against indirect prompt injection (email content is attacker-controlled
  text entering a model's context): read-only tools, no admin surface, no relay/release,
  hard payload caps, no credentials as tool arguments.

**Non-goals (v1)**

- No admin tools (users, groups, visibility rules, admin webhooks, namespaces admin,
  settings, retention, audit log) and no per-user filter/webhook/push CRUD.
- No `POST /messages/:id/release` (forward/replay) — that sends real mail; never expose
  it to a model.
- No mutations at all unless explicitly enabled (see `MAILCOLLECT_MCP_WRITE`).
- No OAuth 2.1 authorization server, no hosted/remote MCP endpoint, no session marks
  (see §7 for the deferred HTTP shape).
- No resources/prompts surface in v1 (tools only); `compare_messages` deferred (the
  diff is browser code in `app/shared/utils/diff.ts`, there is no API for it).
- No new REST endpoints, no storage/schema changes, no `shared/` edits.

## 3. Prior art and the gap (checked 2026-12-24)

| | Mailpit | MailCollect (this proposal) |
|---|---|---|
| Built-in MCP | **No** — maintainer declined `#636`/`#637`/`#657`/`#752` ("an MCP layer would only wrap the same endpoints … adds a new network surface") | `mcp/` stdio package over the same REST API the CLI uses |
| Community MCP | ≥3 unofficial wrappers (`CeDJeY/mailpit-mcp-server`, `exabyteso/mailpit_mcp`, `amirhmoradi/mailpit-mcp`), 0–1★ on the two inspected, wrap the single global inbox | first-party, in-repo, versioned with the API contracts |
| Identity | single global inbox (Basic auth at most) | `mc_*` user tokens, visibility rules, namespaces |
| Wait primitive | none (poll list yourself) | `wait_for_message` with `wait` backlog-first semantics |
| Analysis exposed | via REST (`/api/v1/...` check endpoints) | `get_analysis` + `get_screenshot` tools over `GET /messages/:id/analysis` |
| OpenAPI | `/api/v1/swagger.json` | none (candidate follow-up, §10.2 Q7) |

The honest counter-argument (the Mailpit maintainer's) is that an agent with a shell can
call the REST API itself. Two answers: (1) the MCP surface is cheap *for us* because the
CLI already defines the exact client/query/error conventions to copy; (2) the value is in
the semantics, not the transport — backlog-first `wait`, a single-call analysis summary
without base64 screenshots, image/attachment content blocks, truncation that tells the
model it truncated, and 404-preserving visibility errors. An OpenAPI bridge would not
produce those.

## 4. Architecture (recommended: stdio sidecar package)

```
┌────────────────┐   JSON-RPC over stdio    ┌──────────────────────────┐   HTTPS/HTTP   ┌──────────────────────┐
│ MCP host /     │ ◀──────────────────────▶ │ mailcollect-mcp (mcp/)   │ ─────────────▶ │ MailCollect backend  │
│ coding agent   │  tools/list, tools/call  │  tools → shared schemas  │  Bearer mc_*   │  /api/v1/*           │
└────────────────┘  (stdout = protocol,     │  client.ts (fetch+zod)   │  X-MailCollect-│  visibility rules,   │
                    logs on stderr)          │  stdio via serveStdio()  │  Namespace     │  namespaces, analysis│
┌────────────────┐                           └──────────────────────────┘                └──────────────────────┘
│ mailcollect CLI│  same REST surface, same env vars, same contracts (sibling precedent)
└────────────────┘
```

- **Package:** `mcp/` added to the pnpm workspace list (`pnpm-workspace.yaml` +
  root `package.json` `workspaces`). Name `@mailcollect/mcp`, `"private": true` for v1
  (nothing in this repo is published to npm; distribution is the image + repo, §8), bin
  `mailcollect-mcp` → `src/main.ts` (`#!/usr/bin/env node`, run as
  `node --import tsx mcp/src/main.ts`, same as the CLI wrapper).
- **Transport:** stdio only. `serveStdio(factory)` from `@modelcontextprotocol/server/stdio`
  owns the transport (SDK v2 — verified against the v2 docs on 2026-12-24; v1's
  `new StdioServerTransport()` + `server.connect()` is replaced by `serveStdio`).
  stdout carries JSON-RPC only; every log goes to stderr (SDK `logger` option routed to
  `console.error`).
- **Data path:** REST only, never the DB — the CLI rule (`cli` never opens SQLite) holds
  for `mcp` too. `mcp/src/client.ts` is a fork of `cli/src/client.ts` (176 lines: fetch +
  zod parse + base URL/token/namespace env + error-envelope mapping). No retries beyond
  one `Retry-After`-aware retry inside `wait_for_message`.
- **Server factory:** `buildServer(client, opts)` returns an `McpServer` with every tool
  registered; transport-agnostic so the deferred HTTP shape (§7) can reuse it verbatim.
- **Wire shapes:** import schemas (and `z`, the shared zod v4 instance — pnpm strict
  `node_modules` means the package must not `import 'zod'` directly; `shared` re-exports
  its instance) from `@mailcollect/shared`. Tool `inputSchema`/`outputSchema` are built
  from those or from small tool-local extensions of them.

### File map

```
mcp/
  package.json            @mailcollect/mcp, private, bin mailcollect-mcp, deps: @mailcollect/shared,
                          @modelcontextprotocol/server, tsx; dev: @modelcontextprotocol/client, vitest, typescript, @types/node
  tsconfig.json           mirrors cli/tsconfig.json
  vitest.config.ts
  src/
    main.ts               entry: config from env → buildServer → serveStdio; SIGINT/SIGTERM → handle.close()
    config.ts             env parsing: base URL, token, namespace, write flag, caps, timeout
    client.ts             REST client (fork of cli/src/client.ts): get / getRaw / patch; ApiError envelope
    server.ts             buildServer(client, opts): registers tools, stderr logger, name/version from package.json
    tools/
      messages.ts         list_messages, get_message, search_messages, wait_for_message
      analysis.ts         get_analysis, get_screenshot, rerun_analysis (write-gated)
      attachments.ts      get_attachment
      organize.ts         list_folders, list_namespaces, list_templates; write: set_message_state, move_message, delete_message
    format.ts             truncation, body selection, MessageDetail → MessageView, analysis base64 stripping
  src/__tests__/          unit + stdio e2e (see §9)
```

**Dependency / licence impact.** `@modelcontextprotocol/server` is **Apache-2.0** (new
licence in the tree — `THIRD-PARTY-NOTICES.md` currently lists 16 terms across 861
packages). It must be recorded in `docs/THIRD-PARTY.md` and the notices regenerated
(`pnpm run notices`). If the package ships inside the images, `scripts/gen-notices.mjs`
`SHIP` set (`shared`, `backend`, `cli`, `app`) must gain `mcp`, and the all-in-one
Dockerfile's install filter (`--filter @mailcollect/backend... --filter @mailcollect/cli...`)
must gain `--filter @mailcollect/mcp...`. Facts on the SDK in Appendix B (§12).

## 5. Configuration (env only; no CLI flags)

| Variable | Default | Notes |
|---|---|---|
| `MAILCOLLECT_BASE_URL` (alias `MAILCOLLECT_URL`) | — (required) | API base, e.g. `http://127.0.0.1:8080`; normalised the same way `cli/src/client.ts` does (`normalizeBaseUrl`). In `docker exec` against the all-in-one image that is `http://127.0.0.1:8080` |
| `MAILCOLLECT_TOKEN` | unset → anonymous | `mc_*` personal token, **user scope** is sufficient (admin tokens work but unlock nothing extra). Sent as the HTTP `Authorization` header (scheme `Bearer`, value = the token); when unset, requests resolve to the shared anonymous identity, so a zero-config local instance works |
| `MAILCOLLECT_NAMESPACE` | `default` | default namespace for every call; per-call `namespace` argument overrides. `default` (or empty) sends no header, matching the CLI |
| `MAILCOLLECT_MCP_WRITE` | unset (read-only) | `1` registers the write tools (§6.2). Anything else = read-only |
| `MAILCOLLECT_MCP_MAX_CHARS` | `20000` | default body truncation budget (clamped 1000..200000); a per-call `maxChars` overrides |
| `MAILCOLLECT_MCP_MAX_ATTACHMENT_BYTES` | `1048576` | attachments larger than this are refused with instructions instead of being returned |
| `MAILCOLLECT_MCP_TIMEOUT_MS` | `15000` | per-request HTTP timeout; `wait_for_message` and `rerun_analysis` use their own longer budgets |

**Missing configuration never crashes the host.** The server starts with no env at all;
every tool then returns `isError: true` with the recovery text ("MAILCOLLECT_BASE_URL is
not set — point it at the API, e.g. http://127.0.0.1:8080"). Hosts hide child stderr, so
a startup crash would surface as an opaque "server exited".

## 6. Tool catalogue

14 tools total: 10 read tools always registered, 4 write tools only with
`MAILCOLLECT_MCP_WRITE=1`. Every tool also takes an optional `namespace` (slug) that
overrides `MAILCOLLECT_NAMESPACE` for that call. Every tool returns
`structuredContent` (validated against its `outputSchema`) **and** a `content` text block
carrying the same JSON — hosts differ in which one they show the model; revisit this if
token duplication shows up in practice.

Conventions:

- Limits mirror the REST contracts: `ListQuery.limit` 1..200 (default **20** here, vs the
  API's 50 — smaller context), `query` ≤ 300 chars, `SearchQuery.q` 1..300.
- Ordering is the API's: newest first (`receivedAt desc, id desc`).
- `404` answers are passed through verbatim (`no visible message: <id>`): invisible,
  cross-namespace and missing are deliberately indistinguishable; never "soften" this.
- A `wait` timeout is **not** an error — it is a normal result `{ "timedOut": true }`,
  mirroring CLI exit code 3, so the agent can branch.
- Errors are tool errors (`isError: true`, JSON-RPC success), never protocol errors (§6.4).

### 6.1 Read tools (always registered)

| Tool | Backing call | Input | Output |
|---|---|---|---|
| `list_messages` | `GET /messages` | `query?`, `folder?`, `read?: all\|read\|unread`, `starred?`, `from?`, `to?`, `subject?`, `before?`, `after?` (ISO-8601 UTC), `limit?` (1–200, dflt 20), `cursor?`, `namespace?` | `{ items: MessageSummary[], nextCursor, total }` |
| `get_message` | `GET /messages/:id` (+ `/raw` for raw) | `id`, `format?: text\|html\|raw` (dflt `text`), `maxChars?` (dflt env, max 200000), `includeHeaders?` (dflt true), `namespace?` | `MessageView` (below) |
| `wait_for_message` | poll `GET /messages` (`limit: 1`) | filters as `list_messages` minus `cursor`/`limit`; `timeoutSeconds?` (0–300, dflt 30), `pollIntervalMs?` (500–5000, dflt 1000), `includeBody?` (dflt true), `format?`, `maxChars?`, `namespace?` | `{ timedOut: false, message: MessageView }` or `{ timedOut: true, timeoutSeconds }` |
| `search_messages` | `GET /search` | `q` (1–300), `limit?` (1–200, dflt 20), `namespace?` | `{ items: MessageSummary[], total, q, nextCursor: null }` |
| `get_analysis` | `GET /messages/:id/analysis` | `id`, `namespace?` | `AnalysisOut` (below) |
| `get_screenshot` | `GET /messages/:id/analysis` | `id`, `profile?: desktop\|mobile` (dflt `desktop`), `namespace?` | MCP `image` content block (`image/png` base64) — no structuredContent |
| `get_attachment` | `GET /messages/:id` then `/messages/:id/attachments/:attId` | `id`, `attachmentId`, `namespace?` | content blocks only: `image` (image/*), `text` (text/*, JSON, XML, CSV), or an embedded `resource` with base64 `blob` (everything else), §6.3 |
| `list_folders` | `GET /folders` | `namespace?` | `{ items: FolderWithCount[] }` |
| `list_namespaces` | `GET /namespaces` | — | `{ items: NamespaceView[] }` (only namespaces the viewer may access) |
| `list_templates` | `GET /templates` | `namespace?` | `{ groups: TemplateGroup[], totalGroups }`; each group's `messageIds` capped at 50 client-side (count stays exact) |

**`MessageView`** (returned by `get_message` and `wait_for_message`):

```
MessageSummary fields (id, receivedAt, from, to, subject, snippet, hasAttachments, size,
                       read, starred, folderIds)
+ cc, bcc, messageId, inReplyTo, references, headers? (includeHeaders), attachments[]
+ format: 'text' | 'html' | 'raw'        // what is in `body`
+ body: string | null                    // selected body, truncated to maxChars
+ bodyTotalChars: number                 // length before truncation
+ bodyTruncated: boolean
```

- `format: text` returns `textBody`. **HTML-only messages have `textBody: null`** (by
  design — see `messages.ts` mimeBodies notes), so the handler falls back to `htmlBody`,
  sets `format: 'html'` and says so in a `content` text prefix. Never returns an empty
  body because of this.
- `format: raw` fetches `/messages/:id/raw` (`message/rfc822`, inline attachments
  included) and truncates at `maxChars` like the others.
- Truncation is explicit: `body` ends with `\n…[truncated: showing <n> of <total> chars]`
  and the flags are set. An agent can request more with a larger `maxChars` or read the
  attachment/raw endpoints through the CLI/curl when it needs the whole thing.

**`wait_for_message` semantics** (locked to `cli/src/commands/wait.ts`):

1. **Backlog-first:** the very first check is an immediate `GET /messages?limit=1` with the
   filters. If a stored message matches, it answers at once — CI and "message arrived
   before the agent started waiting" never race.
2. Otherwise poll every `pollIntervalMs` until `timeoutSeconds` elapse; each poll is one
   `GET /messages?limit=1` request.
3. On timeout return `{ timedOut: true, timeoutSeconds }` with `isError` unset and text
   pointing at the filter args (a stale message from an earlier run is the usual cause of
   a surprise hit — see the uniqueness guidance in §10.2 Q8).
4. Progress: when the client supplied `_meta.progressToken`, emit
   `notifications/progress` via `ctx.mcpReq.notify` once per poll with an increasing
   `progress` (elapsed seconds) so hosts with display timeouts show movement. No token →
   no notifications.
5. Cancellation: stop on `ctx.mcpReq.signal` abort and return whatever is known
   (`timedOut` result) without throwing.
6. `429 RATE_LIMITED`: read `Retry-After`, sleep `min(retryAfter, 10s)` once and continue
   if still before the deadline; a second 429 or one past the deadline surfaces as the
   error (§6.4). One second polling = 60 req/min against the global **500 req/min per IP**
   budget (`api/app.ts`), so one agent is cheap; the default was raised from the CLI's
   500 ms deliberately.
7. `includeBody: false` returns only the `MessageSummary` fields (cheaper follow-up when
   the agent will call `get_message` with filters anyway).

Why polling and not the WS hub: the hub (`/api/v1/ws`) exists and supports
`?access_token=`, but it pushes `message_ingested` summaries for *everything* the viewer
can see, so filters would have to be re-implemented client-side and a reconnecting
socket is a second failure mode. Polling matches the CLI and is the portable primitive;
a WS fast path is a possible later optimisation behind the same tool contract.

**`AnalysisOut`** = `MessageAnalysisView` with the screenshot `dataBase64` stripped:

```
linkCheckEnabled, links: LinkCheckSummary | null, compat: CompatReport | null,
spam: SpamReport | null, template: {...} | null,
screenshots: { capturedAt, available, error?,
               shots: [{ profile, mimeType, width, height }] } | null,   // no base64 here
capabilities: { linkCheck, spam, screenshots }
```

Screenshots are the only way `get_analysis` output could blow up a context window
(desktop 1280×800 and mobile 390×844 PNGs per message, `jobs/screenshots.ts`), so the
base64 never travels in the analysis payload; `get_screenshot` turns one shot into an
`image` content block on demand. When an instance has no Chromium sidecar,
`capabilities.screenshots` is false and `get_screenshot` returns `isError` with that
fact (not an empty image).

### 6.2 Write tools (`MAILCOLLECT_MCP_WRITE=1` only)

Not registered — absent from `tools/list` — in the default read-only server, so the
model cannot even attempt them.

| Tool | Backing call | Input | Output |
|---|---|---|---|
| `set_message_state` | `PATCH /messages/:id/state` | `id`, `read?`, `starred?`, `folderIds?` (≥1 required, enforced by the API), `namespace?` | `{ messageId, state }` |
| `move_message` | `GET /folders` (resolve name-or-id, case-insensitive like the CLI) → `GET /messages/:id` → `PATCH /state` | `id`, `folder`, `namespace?` | `{ messageId, folder: {id, name}, folderIds }` — labels are **additive** (union), matching `mailcollect move` |
| `delete_message` | `DELETE /messages/:id` | `id`, `namespace?` | `{ ok: true }` — per-user soft delete |
| `rerun_analysis` | `POST /messages/:id/analysis/rerun` | `id`, `namespace?` | `AnalysisOut` — HTTP timeout 60 s; may take seconds (link checks, Chromium) |

Why writes are opt-in: message bodies are attacker-controlled text. The worst an
injected instruction can do against the default server is consume context and mislead its
own run; with writes enabled it can also delete/re-label that user's mail. The flag is
set by the operator in the host configuration, not by the tool arguments, so injected mail
text cannot turn it on. Admin surfaces stay out either way (§2).

### 6.3 Attachments, sizes, truncation

- `get_attachment` first reads `GET /messages/:id` to find `attachments[].id` and its
  `size`. If `size > MAILCOLLECT_MCP_MAX_ATTACHMENT_BYTES`, return `isError: true` with
  text: the filename, the size, the cap and the two ways to get the bytes outside the
  model context (`GET /api/v1/messages/:id/attachments/:attId` with the bearer, or the
  message's `attachments.zip`).
- Otherwise fetch the bytes and pick a content block: `image/*` → `image` block (base64
  comes straight from the API response); `text/*`, `*.json`, `*.xml`, `*.csv` → `text`
  block (UTF-8, lossy decode allowed, capped at `maxChars`); anything else → an embedded
  `resource` block with `uri: mailcollect://messages/<id>/attachments/<attId>`, the
  `mimeType` and the base64 `blob`.
- Caps everywhere a payload enters the model: body chars (`maxChars`, default 20 000, max
  200 000), attachment bytes (1 MiB default), list page (≤ 200 summaries, default 20),
  template message ids (50 per group). A hostile message (huge HTML, base64-bomb raw MIME)
  can cost at most the configured caps per call.

### 6.4 Errors

All data-path failures come back as MCP **tool errors**: `{ isError: true, content:
[{type: 'text', text}] }` (JSON-RPC success — the model reads and recovers). The SDK also
converts a thrown exception into the same shape; the client's `ApiError` is caught and
rendered explicitly so the API's `code` and `message` survive.

| Situation | Text the model sees |
|---|---|
| `AUTH_REQUIRED` (401) | `AUTH_REQUIRED: authentication required — set MAILCOLLECT_TOKEN to a personal API token …` |
| `AUTH_INVALID` / `AUTH_TOKEN_EXPIRED` (401) | `<CODE>: … check MAILCOLLECT_TOKEN (mint a new token …) or MAILCOLLECT_BASE_URL` |
| `FORBIDDEN` (403) | API message verbatim |
| `NOT_FOUND` (404) | API message verbatim (`no visible message: <id>`, `unknown namespace: <slug>`) — never elaborated |
| `VALIDATION` (400/422) | API message + `details` (the shared zod issues) — the model fixes its arguments |
| `RATE_LIMITED` (429) | `RATE_LIMITED: retry after <n>s` (from `Retry-After`) |
| `INTERNAL` / `UPSTREAM_UNAVAILABLE` (5xx) | API message verbatim |
| Unreachable / timed out | `Cannot reach MailCollect at <base URL>: <cause>` |
| Tool argument schema violation | Produced by the SDK before the handler runs (`limit: Too big: expected number to be ≤200`) — nothing to implement |
| `wait_for_message` timeout | **not an error**: `{ timedOut: true }` (§6.1) |

Server-side config problems (no base URL, unknown namespace in the arg, write tool called
somehow without the flag) use the same `isError` channel with recovery text. Protocol
errors are reserved for genuinely malformed JSON-RPC/SDK requests.

## 7. Deferred shape: in-backend Streamable HTTP

Only if remote/hosted MCP is wanted later (e.g. a team gateway, a claude.ai-style web
connector, or agents that cannot spawn a process). Sketch, not planned for v1:

- Mount `POST /api/v1/mcp` inside the backend with SDK v2's `@modelcontextprotocol/fastify`
  + `@modelcontextprotocol/node`: `createMcpFastifyApp({ allowedHosts: … })` (Host/Origin
  validation — DNS-rebinding protection is built in), `createMcpHandler(factory)` +
  `toNodeHandler`, and the caller's bearer verified from `request.headers.authorization`
  and attached as `request.raw.auth` (handlers read it from the request context). Stateless
  per-request factory, no session store.
- Tool code is shared: `buildServer(client)` is transport-agnostic, and the HTTP mount
  constructs the same `client` pointed at the backend's own loopback URL with the caller's
  bearer (or wraps `app.inject`). Nothing in `tools/` changes.
- Cost and why it waits: it edits integrator-owned seams (`backend/src/api/app.ts`,
  `src/index.ts`), adds the MCP SDK to the backend's production graph, spends the shared
  500 req/min per-IP budget, needs `allowedHosts` plumbing and its own tests — and the
  spec's authorization story is **OAuth 2.1** (protected-resource metadata + resource
  indicators), while our tokens are static bearers. Static bearer works for desktop agents
  that can set headers; browser connectors would need OAuth discovery endpoints, which is
  a project of its own. Revisit when someone needs the HTTP shape.

## 8. Distribution, install, documentation

- **Today:** inside the all-in-one image next to the CLI — `Dockerfile.all` gains a
  `/usr/local/bin/mailcollect-mcp` wrapper (`cd /app/mcp && exec node --import tsx
  /app/mcp/src/main.ts "$@"`) and the install filter `--filter @mailcollect/mcp...`;
  from a checkout via `node --import tsx /path/to/mailcollect/mcp/src/main.ts` or
  `pnpm --filter @mailcollect/mcp start`.
- **npm: not for v1** (§10.2 Q1 resolved). No workspace is published today: the images are
  the distribution channel and the CLI ships inside `mailcollect-all` as a
  tsx-from-source wrapper. An npm package would add the repo's first build/publish
  pipeline (compiled JS or `tsx` at runtime, provenance, claiming the `@mailcollect`
  scope — `@mailcollect/mcp` and `@mailcollect/cli` are unclaimed on the registry today)
  for one persona the image can cover. The fallback for "laptop agent + remote instance,
  no checkout" is a small `mailcollect/mcp` OCI image on the existing Docker Hub release
  pipeline, or the §7 HTTP shape; the official MCP registry lists OCI packages and
  remote-only entries, so npm is not required for discovery either.
- **Host configuration** (illustrative; host syntax moves — the values to configure are
  `command`, `args` and `env`; the two shapes below are the common `mcpServers` JSON for
  Claude Code/Desktop, Cursor, … and Codex's TOML `mcp_servers` table):

  ```jsonc
  // .mcp.json / mcpServers block — Claude Code, Claude Desktop, Cursor, …
  // Option A: reuse the all-in-one container the app is already sending mail to.
  {
    "mcpServers": {
      "mailcollect": {
        "command": "docker",
        "args": ["exec", "-i",
                 "-e", "MAILCOLLECT_BASE_URL=http://127.0.0.1:8080",
                 "-e", "MAILCOLLECT_TOKEN=mc_…",
                 "mailcollect", "mailcollect-mcp"]
      }
    }
  }
  ```

  ```jsonc
  // Option B: from a checkout (no token = anonymous, fine for zero-config local).
  {
    "mcpServers": {
      "mailcollect": {
        "command": "node",
        "args": ["--import", "tsx", "/path/to/mailcollect/mcp/src/main.ts"],
        "env": { "MAILCOLLECT_BASE_URL": "http://127.0.0.1:8080", "MAILCOLLECT_NAMESPACE": "default" }
      }
    }
  }
  ```

  ```toml
  # Codex (~/.codex/config.toml)
  [mcp_servers.mailcollect]
  command = "node"
  args = ["--import", "tsx", "/path/to/mailcollect/mcp/src/main.ts"]
  env = { MAILCOLLECT_BASE_URL = "http://127.0.0.1:8080" }
  ```

- **Docs to ship with the implementation:** this file becomes the reference (flip the
  status line), README gains a short "AI agents / MCP" bullet next to the CLI section
  with the env table rows above, `ARCHITECTURE.md` §1 layout line (`/mcp` workspace) and
  §3 CLI line, `docs/DEPLOYMENT.md` notes the bin inside `mailcollect-all`, and
  `docs/THIRD-PARTY.md` records the Apache-2.0 dependency.
- **Token minting:** `mailcollect tokens create "agent"` (CLI), Settings → API tokens in
  the UI, or `POST /api/v1/auth/tokens` with `{ "label": "agent", "scopes": "user" }`.
  Token creation already accepts `scopes: user|admin` and optional `expiresAt`.

## 9. Verification plan

Nothing is claimed without a run artifact; every gate below is run from the worktree.

1. **Unit (vitest, fake fetch — the CLI's test precedent):**
   - tool input schemas accept/reject the API's own limits (via `@modelcontextprotocol/client`
     in-memory, like the SDK docs' `Test a server` recipe) and `tools/list` names are exactly
     the 10 read tools without the flag, 14 with it;
   - `list_messages` query-string serialisation against `ListQuery`; cursor passthrough;
   - `get_message`: text/html/raw selection, HTML-only fallback (`textBody: null` →
     `format: 'html'`), truncation boundary (`maxChars` + 1), flags, `includeHeaders`;
   - `get_analysis`: screenshot base64 never appears in structured output; template and
     capabilities objects pass through;
   - `get_attachment`: size gate, image/text/resource routing, 404 passthrough;
   - `wait_for_message` with injected clock/sleep: backlog hit answers on the first call
     (no sleep), timeout returns `{timedOut:true}` not an error, polls at the configured
     interval, honours `Retry-After` once on 429, aborts on signal;
   - error mapping table §6.4 for each API error code and for unreachable/timeout;
   - namespace: per-call arg beats env, `default`/empty sends no header.
2. **stdio e2e (real process):** spawn `node --import tsx mcp/src/main.ts` with a stub
   server that mirrors the real response shapes (the CLI's `live-shape-stub.mjs` pattern),
   connect with `@modelcontextprotocol/client` over stdio, `tools/list`, `tools/call`
   happy paths, assert stdout carries only protocol lines (stderr has the banner) and the
   process exits cleanly on stdin EOF.
3. **Live smoke against a booted backend:** backend on ephemeral high ports with a
   temporary `DATA_DIR` and admin bootstrap, `POST /auth/tokens` to mint an `mc_*`
   token, send one real SMTP message through the SMTP listener, then: `wait_for_message` answers
   from the backlog; a second `wait_for_message` with a unique `to:` answers when a new
   SMTP message lands mid-wait; `get_message` returns the body; `get_analysis` returns the
   link-check/compat blocks; cross-namespace id answers the 404 text; anonymous mode
   (no token) sees the seeded allow-all inbox on a fresh instance.
4. **Manual inspector check:** `npx @modelcontextprotocol/inspector node --import tsx
   mcp/src/main.ts` → Tools tab lists and calls the surface (SDK-documented smoke).
5. **Gates:** `pnpm -r --workspace-concurrency=1 typecheck`, `pnpm -r
   --workspace-concurrency=1 test`, `pnpm run notices:check` (after `pnpm run notices`).
   Revert harness mock report churn in `docs/reports/pkg-test` unless a report refresh is intended.

Rough effort (estimate, not measured): ~600–900 LOC + tests for M1+M2, proportional to the
CLI package (176-line client + 8 command files, 33 tests). No backend code.

## 10. Milestones and open questions

### 10.1 Milestones

Each milestone is a reviewable PR on `feat/mcp` (or stacked PRs); M1 does not merge until
this design is accepted.

| | Scope | Done when |
|---|---|---|
| **M0** | this design doc | reviewed; open questions §10.2 resolved or explicitly deferred |
| **M1** | package skeleton (`mcp/`, workspace wiring), `config.ts`, `client.ts`, `buildServer`, read tools: `list_messages`, `get_message`, `search_messages`, `wait_for_message` | unit tests + stdio e2e against the shape-mirroring stub green; `pnpm -r typecheck` green; live smoke of the wait backlog/hit paths; notices regenerated (`notices:check`) |
| **M2** | `get_analysis`, `get_screenshot`, `get_attachment`, `list_folders`, `list_namespaces`, `list_templates` | unit tests for base64 stripping, attachment routing/size gate, truncation caps; live analysis smoke |
| **M3** | write tools behind `MAILCOLLECT_MCP_WRITE`, `Dockerfile.all` bin + filter (if §10.2 Q2 = ship), docs (this file flipped to implemented, README bullet, `ARCHITECTURE.md` lines, `docs/THIRD-PARTY.md`) | gates green; full tool list (10 / 14) asserted; image smoke via `docker exec -i … mailcollect-mcp` |
| **M4** (deferred) | in-backend Streamable HTTP (§7), OAuth 2.1 metadata, Tasks extension, resources/prompts, `compare_messages` | only if a host/connector need appears |

### 10.2 Open questions (decisions needed at implementation time)

1. **Publish to npm? — resolved: no for v1.** Nobody *needs* it: the local Docker user
   runs the bin inside `mailcollect-all` (§8); a repo/CI user has the checkout; the only
   persona without a no-npm path is a laptop agent talking to a *remote* instance with
   neither Docker nor a checkout. All workspaces are `private: true` today with no publish
   job and no npm credentials in CI, and the CLI precedent is an image wrapper — npm would
   add the repo's first build/publish pipeline for that one case. Revisit when (a) that
   persona shows up concretely, (b) the package grows a compiled-JS build for another
   reason, or (c) the MCP registry entry wants an npm package (it also accepts OCI and
   remote-only entries, checked 2026-12-24).
2. **Does `mcp` ship in the images in v1?** (This is the real distribution decision now
   that Q1 is closed — without it the only install path is a checkout.) If yes: add it to `scripts/gen-notices.mjs`
   `SHIP`, bump the `Dockerfile.all` filter, and regenerate notices (package count grows
   from 861 with the Apache-2.0 SDK subtree). If it stays a repo-only tool, notices are
   unaffected — but then `docker exec` installs need a local build.
3. **Wait ergonomics vs host tool timeouts.** Some hosts cap a tool call well below 30 s.
   Defaults: `timeoutSeconds` 30, max 300, progress notifications every poll. Revisit if
   real hosts cut calls short; the spec's **Tasks extension** (2026-07-28) is the
   spec-native answer for long waits and a candidate for a later milestone.
4. **Duplicate JSON in `structuredContent` + text content** (§6) — keep, or text-only until
   a host is seen to mis-render one of them.
5. **Write flag granularity** — one `MAILCOLLECT_MCP_WRITE=1` switch now; a per-tool
   allowlist is more work with no demonstrated demand.
6. **`compare_messages`** — would need a server-side diff (port of
   `app/shared/utils/diff.ts`, bounded LCS, MAX_DP 600) or two `get_message` calls. Not in
   v1; the agent can diff two bodies itself.
7. **OpenAPI spec for the REST API** — Mailpit exposes `/api/v1/swagger.json`; MailCollect
   has none. Separate, useful for generic API agents and docs, not required for this work.
8. **Uniqueness guidance for `wait`.** Backlog-first `wait` can return a message from an
   earlier run matching loose filters. Document (and put in the tool description) the
   reliable pattern: capture `receivedAt` before triggering the flow and pass `after`, or
   use a per-run unique recipient (e.g. plus-addressing) or subject token.

## 11. Appendix A — endpoint map (verified on `main` @ v1.4.1, 2026-12-24)

| Tool | Method + path | Shared schema(s) |
|---|---|---|
| `list_messages` | `GET /api/v1/messages` | `ListQuery` → `ListResult` (`MessageSummary`) |
| `get_message` | `GET /api/v1/messages/:id`, `…/:id/raw` | `MessageDetail`; raw = `message/rfc822` |
| `wait_for_message` | `GET /api/v1/messages?limit=1` (poll) | `ListQuery` → `MessageSummary` → `MessageDetail` |
| `search_messages` | `GET /api/v1/search?q&limit` | inline `SearchQuery` (q ≤ 300, limit ≤ 200) → `{items,total,q,nextCursor}` |
| `get_analysis` / `get_screenshot` / `rerun_analysis` | `GET /api/v1/messages/:id/analysis`, `POST …/analysis/rerun` | `MessageAnalysisView` (+ `LinkCheckSummary`, `CompatReport`, `SpamReport`, `ScreenshotReport`) |
| `get_attachment` | `GET /api/v1/messages/:id/attachments/:attId` | `AttachmentMeta` |
| `list_folders` | `GET /api/v1/folders` | `FolderListResponse` / `FolderWithCount` |
| `list_namespaces` | `GET /api/v1/namespaces` | `NamespaceListResponse` |
| `list_templates` | `GET /api/v1/templates` | `TemplateListResponse` / `TemplateGroup` |
| `set_message_state` | `PATCH /api/v1/messages/:id/state` | `MessageStatePatch` → `{messageId, state}` |
| `move_message` | `GET /api/v1/folders` + `GET /api/v1/messages/:id` + `PATCH …/state` | as above (same steps as `cli/src/commands/actions.ts` `move`) |
| `delete_message` | `DELETE /api/v1/messages/:id` | `{ ok: true }` |

Deliberately **not** mapped: `/auth/*` (except token minting outside the MCP server),
`/filters*`, `/webhooks*`, `/push/*`, `/admin/*` (incl. `/admin/namespaces`,
`/admin/settings`, `/admin/webhooks/*`, `/admin/retention/run`), `/messages/:id/release`,
`/threads`, `/ws`, `/healthz`, `/metrics`, `/auth/me/preferences`.

Also verified for the auth/env section: `ApiTokenCreateRequest` accepts the scope enum
`user` or `admin`; auth resolves a personal `Authorization` bearer (`mc_*`), the `mc_at`
cookie, or `?access_token=` and falls back to the shared anonymous identity when no
credential is presented; every route runs the authenticate preHandler; a missing or
disabled account falls back to "no valid credential". Namespace selection:
`X-MailCollect-Namespace: <slug>` header (wins) or `?namespace=<slug>`, lower-cased,
absent/`default` = the default namespace; unauthorized namespace → 404.

## 12. Appendix B — dependency facts (registry + docs checked 2026-12-24)

| Package | Version | Licence | Notes |
|---|---|---|---|
| `@modelcontextprotocol/server` | **2.6.0** (published 2026-12-17) | Apache-2.0 | SDK **v2** line; implements MCP spec **2026-07-28**; `engines.node >= 20` (repo runs Node 26, root `engines >=22`); deps: `zod`, `@opentelemetry/api`, `@modelcontextprotocol/core`; ~169 M downloads/month |
| `@modelcontextprotocol/client` | 2.6.0 | Apache-2.0 | test-only (devDependency) for the in-process/stdio client |
| `@modelcontextprotocol/fastify` | 2.0.1 | Apache-2.0 | optional, HTTP shape only (§7); peer `fastify ^5.2.0`, `@modelcontextprotocol/server ^2.3.0` |
| `@modelcontextprotocol/node` | 2.1.3 | Apache-2.0 | optional, HTTP shape only (`toNodeHandler`) |
| `@modelcontextprotocol/sdk` (v1.x) | 1.32.3 | MIT | previous line, bug/security fixes only until ≥2027-01-27 — **do not start here** |
| `fastmcp` / `mcp-handler` | 4.30.x / 2.6.0 | MIT / Apache-2.0 | third-party frameworks with extra runtime deps — rejected |

SDK v2 API points this design relies on (from the v2 docs, 2026-12-24):
`serveStdio(factory)` → `StdioServerHandle.close()`;
`server.registerTool(name, { description, inputSchema, outputSchema }, handler)`
with zod v4 schemas and `structuredContent`; tool errors = `{ content, isError: true }`
(thrown errors are converted to the same); progress via `ctx.mcpReq._meta?.progressToken`
+ `ctx.mcpReq.notify({ method: 'notifications/progress', params })`; cancellation via
`ctx.mcpReq.signal`; `logger` option for SDK diagnostics (route to stderr on stdio);
HTTP: `createMcpHandler(factory)` + `toNodeHandler` + `createMcpFastifyApp({ allowedHosts })`.
`ProtocolError` / `ProtocolErrorCode` replace v1's `McpError` / `ErrorCode`.

## 13. Appendix C — what this design touches (implementation checklist)

- [ ] `pnpm-workspace.yaml` + root `package.json` `workspaces`: add `mcp`
- [ ] `mcp/` package (package.json, tsconfig, vitest config, src/*, tests)
- [ ] `package.json` (root): maybe a `dev:mcp` script; `pnpm run notices` regenerated
- [ ] `docs/THIRD-PARTY.md`: Apache-2.0 dependency election entry; regenerate
      `THIRD-PARTY-NOTICES.md` (`notices:check` green)
- [ ] if shipped in images: `Dockerfile.all` install filter + `mailcollect-mcp` wrapper,
      `scripts/gen-notices.mjs` `SHIP` + `mcp`
- [ ] `docs/MCP.md` status → implemented, env table, tool list; README "MCP" bullet;
      `ARCHITECTURE.md` layout/CLI lines
- [ ] `CHANGELOG.md` at release time (not in the feature PR)
- [ ] untouched on purpose: `shared/`, `backend/`, `docs/STATUS.json` (integrator-owned)
