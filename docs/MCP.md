# MCP server (agent-facing surface) — design

> Status: **implemented** (2026-12-24, merged-branch `feat/mcp`, design rev 2 against
> `main` @ v1.4.1; see §16 for the implementation record and the small deviations from
> this design). Rev 2 replaced the stdio-package shape of rev 1 with an **in-server MCP
> endpoint**: the backend serves it itself, there is nothing to install, and tools call
> the existing `/api/v1` handlers in-process. See Appendix C for what changed and why.
> Source of truth for requirements stays `PROJECT_NOTES.md`; conventions from
> `ARCHITECTURE.md`; the IMAP milestone (`feat/imap-server`) is unrelated to this work.

## 1. Summary

Add a first-party **MCP (Model Context Protocol) server** so coding agents (Claude Code,
Codex, Cursor, Hermes, …) can wait for, read and inspect captured mail as typed tool
calls instead of shelling out to the CLI or hand-rolling curl.

**Recommendation — MCP is a wrapper for the API, served by the API server itself.**

- **One new route**: `POST /api/v1/mcp` (Streamable HTTP, stateless, per-request
  `McpServer`), registered **only when `MCP_ENABLED=1`** (default off). No new process,
  image, port or package to install. Behind it sits the SDK v2 handler
  (`createMcpHandler` + `toNodeHandler`) mounted on the existing Fastify app.
- **Same auth as everything else**: the route sits under the same `/api/v1` surface, so
  the existing authenticate preHandler resolves a personal `mc_*` token (or JWT / cookie
  / anonymous), and the existing CSRF guard, rate limit, namespace resolution, visibility
  rules, validation and error envelopes apply unchanged. "Point your agent at
  `https://<host>/api/v1/mcp` with an `Authorization` header" is the whole client setup.
- **Tools call the API, literally**: each tool forwards the caller's credentials to the
  app's own route handler via `app.inject()` (Fastify's in-process HTTP). No business
  logic is duplicated; the MCP layer only shapes input/output, truncates, and strips
  payloads that would blow a context window.
- **14 tools**: 10 read tools always; 4 state-changing tools only with
  `MCP_ALLOW_WRITE=1`. Read-only by default because mail bodies are attacker-controlled
  text entering a model's context. No admin tools, no `messages/:id/release`.
- **Nothing else changes**: no `shared/` contracts, no storage, no `AppEnv` beyond two
  boolean flags, no docker image composition (the backend image is rebuilt with the two
  SDK dependencies).

Why now: Mailpit — the product this project tracks for parity — has **explicitly
declined** a built-in MCP server repeatedly (`axllent/mailpit#636`, `#637`, `#657`,
`#752` — the last closed 2026-10-17 as *not planned*; "an MCP layer would only wrap the
same endpoints … adds a new network surface"). In MailCollect the wrapper runs *inside*
the server that already authenticates, authorizes and rate-limits those endpoints, behind
an opt-in flag — the network-surface objection does not apply, and the cost is one route
plus one flag. MailCollect's differentiators (accounts, visibility rules, per-user tokens,
namespaces, analysis: link check / compat / spam / screenshots / templates) have no
adapter anywhere else.

## 2. Goals / non-goals

**Goals**

- An agent that triggered a signup / reset / checkout flow can, in one or two tool
  calls: wait for the message (backlog-first, like `mailcollect wait`), read its text
  or HTML, get its links with status codes, check HTML/client compatibility, read the
  spam score, list attachments, and fetch an attachment or a rendered screenshot.
- **Zero install**: an operator sets `MCP_ENABLED=1` on an existing deployment; a user
  mints a token (`mailcollect tokens create` / Settings → API tokens) and configures
  their MCP host with a URL and an `Authorization` header. A zero-config anonymous
  instance works with no header at all.
- Same identity and visibility model as the UI/CLI: a token sees exactly what its user
  sees, in the namespace it is a member of.
- One source of truth for shapes and behaviour: tool inputs/outputs derive from the zod
  contracts in `shared/`; every data operation goes through the same `/api/v1` handler
  the UI and CLI use.
- Safe defaults against indirect prompt injection: read-only tools, no admin surface, no
  relay/release, hard payload caps, no credentials as tool arguments.

**Non-goals (v1)**

- No admin tools (users, groups, visibility rules, admin webhooks, namespaces admin,
  settings, retention, audit log) and no per-user filter/webhook/push CRUD.
- No `POST /messages/:id/release` (forward/replay) — that sends real mail; never expose
  it to a model.
- No mutations at all unless `MCP_ALLOW_WRITE=1`.
- No OAuth 2.1 authorization-server/discovery endpoints, no browser-based web connectors
  (see §7), no MCP sessions / resumability / server-initiated GET streams, no Tasks
  extension, no resources or prompts (tools only), no `compare_messages` (the diff is
  browser code in `app/shared/utils/diff.ts`, there is no API for it).
- No stdio package, no npm publish, no separate sidecar or image (Appendix C).

## 3. Prior art and the gap (checked 2026-12-24)

| | Mailpit | MailCollect (this proposal) |
|---|---|---|
| Built-in MCP | **No** — maintainer declined `#636`/`#637`/`#657`/`#752` ("an MCP layer would only wrap the same endpoints … adds a new network surface") | `POST /api/v1/mcp` on the API server, opt-in (`MCP_ENABLED=1`) |
| Community MCP | ≥3 unofficial wrappers (`CeDJeY/mailpit-mcp-server`, `exabyteso/mailpit_mcp`, `amirhmoradi/mailpit-mcp`), 0–1★ on the two inspected, wrap the single global inbox, each needs its own install/config | first-party, in-repo, versioned with the API contracts, nothing to install |
| Identity | single global inbox (Basic auth at most) | `mc_*` user tokens, visibility rules, namespaces |
| Wait primitive | none (poll list yourself) | `wait_for_message` with `wait` backlog-first semantics, woken in-process |
| Analysis exposed | via REST (`/api/v1/...` check endpoints) | `get_analysis` + `get_screenshot` tools over the analysis view |
| OpenAPI | `/api/v1/swagger.json` | none (candidate follow-up, §11.2 Q6) |

The honest counter-argument is that an agent with a shell can call the REST API itself.
The value is in semantics, not transport: backlog-first `wait`, a single-call analysis
summary without base64 screenshots, image/attachment content blocks, truncation that
tells the model it truncated, and 404-preserving visibility errors. Doing that inside the
server costs one route and one tool registry — no new deployable, no auth story.

## 4. Architecture (Streamable HTTP inside the backend)

```
MCP host / coding agent
  │  POST /api/v1/mcp        Streamable HTTP (JSON-RPC), Accept: application/json, text/event-stream
  │  Authorization header (Bearer + mc_ token; optional — zero-config anonymous instance)
  │  X-MailCollect-Namespace: <slug>   (optional per-request default namespace)
  ▼
MailCollect backend (Fastify, existing app)
  ├─ authenticate preHandler (existing) ─────────────▶ viewer = { anonymous | user, role }
  ├─ Origin guard (same check as the WS route) ──────▶ 403 cross-origin browser calls
  ├─ /api/v1/mcp route (only when MCP_ENABLED=1)
  │     reply.hijack() → toNodeHandler(createMcpHandler(factory))(req.raw, reply.raw, req.body)
  │     factory({ authInfo }) builds a fresh McpServer per HTTP request:
  │        authInfo = { viewer, namespaceSlug }   (set on request.raw.auth by the route)
  │        tools ── injectedApi(method, path, {query, body, namespace})
  │                   └─ app.inject() with forwarded Authorization/Cookie + X-MailCollect-Namespace
  │                        └─ existing /api/v1 route handler (zod parse, resolveNamespace,
  │                           visibility, analysis view, error envelope) ──▶ storage
  └─ ctx.bus  ('message_ingested' wake-up for wait_for_message)
```

### 4.1 Mounting the endpoint

Verified against the SDK v2 docs (2026-12-24; see Appendix B): the Fastify recipe is
`createMcpHandler(factory)` (from `@modelcontextprotocol/server`) → `toNodeHandler(handler)`
(from `@modelcontextprotocol/node`), then a route that hands it `request.raw`,
`reply.raw` and the already-parsed `request.body`:

```ts
// backend/src/api/routes/mcp.ts — as implemented (registerMcpRoute is called by
// app.ts only when MCP_ENABLED is on; app.ts stays the only mount point)
export function registerMcpRoute(app, ctx, { allowWrite }) {
  const handler = createMcpHandler(
    (requestContext) => buildMcpServer({ app, ctx, scope: scopeFromAuthInfo(requestContext.authInfo), allowWrite }),
    { onerror: (err) => app.log.error({ err: err.message }, 'mcp handler error') },
  )
  const nodeHandler = toNodeHandler(handler, { onerror: … })

  app.all('/api/v1/mcp', async (request, reply) => {
    if (isCrossOrigin(request)) throw new ApiError(403, 'FORBIDDEN', 'cross-origin MCP request refused')
    const raw = request.raw as typeof request.raw & { auth?: AuthInfo }
    raw.auth = authInfoForRequest(request)   // { token:'', clientId, scopes, extra:{ scope: { authorization?, cookie?, namespace } } }
    reply.hijack()                           // the Node handler writes reply.raw itself
    await nodeHandler(raw, reply.raw, request.body ?? undefined)
  })
  app.addHook('onClose', async () => { await handler.close() })
}
```

- Mounted at root scope next to `registerWsRoute` (full path `/api/v1/mcp`) so the route
  and the MCP tools share one `app` reference for `app.inject()`.
- `app.all` so the handler answers every method (POST serves JSON-RPC; other methods get
  the transport's spec responses).
- **Disabled ⇒ the route does not exist** (Fastify 404) — no handler, no cost, nothing
  to probe for unauthenticated callers.
- `factory` runs **once per HTTP request**; the instance holds no state between requests,
  so the endpoint is stateless and horizontal scaling needs nothing (same as the REST
  API). Sessions, resumability, server-initiated streams are not offered in v1.
- `reply.hijack()` because the SDK handler writes directly to the Node response
  (including SSE streams when progress notifications are emitted); verified — responses
  and log hooks behave (no double-send) in the integration suite.
- `handler.close()` is registered as an `onClose` hook, so `bundle.app.close()` (and the
  `index.ts` SIGTERM drain) aborts in-flight MCP calls (`wait_for_message` could be
  holding a request open). No edit to `index.ts` was needed.
- `app.ts` change is one conditional call plus the `BuildAppOptions.mcp` test override:
  `const mcp = options.mcp ?? mcpConfigFromEnv(); if (mcp.enabled) registerMcpRoute(...)`.

### 4.2 Auth, origin and CSRF

- The route lives under the same authenticated surface as every `/api/v1` route: the
  app-level `authenticate` preHandler (`api/auth.ts`) resolves, in order, a personal
  `mc_*` API token from `Authorization: Bearer`, a JWT bearer, the `mc_at` cookie, or the
  shared anonymous identity. `request.viewer` is what counts; the route copies it into
  `authInfo` — **no second auth system**.
- Recommended: a **user-scope** `mc_*` token; admin tokens work but unlock nothing extra
  (no admin tools). Anonymous works when the instance allows it (zero-config mode),
  exactly as the web UI does.
- **CSRF**: cookie-authenticated cross-origin requests are already refused by the guard
  in `api/auth.ts`; bearer-token clients are not CSRF-able.
- **Origin (DNS-rebinding / hostile page)**: reuse the rule the WS route already applies
  (`api/routes/ws.ts` `crossOrigin`): if an `Origin` header is present and its host ≠
  the request's `Host`, answer 403 before the handler runs. Non-browser clients send no
  `Origin` and pass. Cross-origin browser MCP connectors are not supported in v1 (§7);
  the API's CORS default is deny-all and a hijacked response carries no CORS headers
  anyway.
- **Auth failures** surface as the API's standard 401/403 JSON error envelope (from the
  preHandler), not as an OAuth `WWW-Authenticate` challenge. Hosts that require OAuth
  discovery to connect are out of scope for v1 — desktop/CLI agents that accept a static
  header are the audience.

### 4.3 How tools reach the API: `app.inject()`

Every tool is a thin translation over an existing route, called **in-process** with
Fastify's `app.inject()`:

```
injectedApi('GET', '/api/v1/messages', { query, namespace })   →   inject({
  method: 'GET', url: '/api/v1/messages?…',
  headers: { authorization, cookie, 'x-mailcollect-namespace': arg ?? requestDefault },
})                                                             →   the real route handler
```

- Forwarded credentials: the outer request's `Authorization` and `Cookie` headers (if
  any). Everything else (zod `parseInput`, `resolveNamespace`, `loadScoped` visibility,
  `buildAnalysisView`, `mimeBodies`, state patch validation, error envelopes, the
  `{error:{code,message,details}}` shape) is the route's own, unchanged.
- Namespace: a tool's `namespace` argument overrides; otherwise the outer request's
  `X-MailCollect-Namespace` header applies; otherwise `default` — the same resolution
  path as the REST API (`resolveNamespace` → 404 `unknown namespace: <slug>` on miss or
  non-membership).
- Binary responses (`/messages/:id/raw`, `/messages/:id/attachments/:attId`) are read
  from `inject`'s `rawPayload` Buffer; JSON responses are parsed and, where the tool
  reshapes them, validated against the shared schema.
- Why inject instead of calling `storage` directly: the route handlers are the single
  source of truth for visibility, namespace access and validation; they are covered by
  the existing api suite; and nothing in the integrator-owned route files has to be
  refactored or extracted. It is literally "a wrapper for the API".
- Known caveat to verify in M1: injected requests re-run the route's hooks, including
  the global rate limiter (@fastify/rate-limit, 500 req/min per IP), keyed to the
  loopback bucket. One tool call is therefore 1 outer POST + 1–2 injected requests — far
  below the budget for an agent, but if it ever binds, the hot read tools can be moved
  to direct storage calls or the injected path can carry a loopback-only marker.
- `wait_for_message` does **not** poll the HTTP route: it awaits `ctx.bus.on('message_ingested')`
  (the in-process event bus already in `ApiContext`) as a wake-up and then re-runs the
  same injected list query — §6.1.

### 4.4 Code layout and seams touched

```
backend/src/mcp/
  config.ts        MCP_ENABLED / MCP_ALLOW_WRITE (process.env, module-local) + payload/timing constants
  errors.ts        ToolError + API error-envelope → tool-error text mapping
  result.ts        ok() / contentOnly() / fail() / guarded() result builders
  schemas.ts       tool output schemas (MessageView, ListOut, SearchOut, WaitOut, AnalysisOut,
                   templates, state, move, delete) derived from the shared contracts
  format.ts        clampMaxChars, clipChars, buildMessageView, stripAnalysis
  api.ts           createInjectedApi(app, scope): app.inject wrapper, header forwarding,
                   URL building, error-envelope → ToolError mapping, rawPayload bytes
  wait.ts          waitForMatch: bus-woken lookup loop with deadline, abort and tick hook
  server.ts        buildMcpServer({ app, ctx, scope, allowWrite }): fresh McpServer per request
  tools/types.ts   ToolEnv { api, bus, allowWrite }
  tools/messages.ts     list_messages, get_message, search_messages, wait_for_message
  tools/analysis.ts     get_analysis, get_screenshot, rerun_analysis (write-gated)
  tools/attachments.ts  get_attachment
  tools/organize.ts     list_folders, list_namespaces, list_templates;
                        write: set_message_state, move_message, delete_message
  __tests__/tools.test.ts   unit tests (InMemoryTransport + fake app.inject)
backend/src/api/routes/mcp.ts    the route (registered only when MCP_ENABLED)
backend/src/api/__tests__/mcp.test.ts   integration tests (real stack + real SDK client)
backend/src/api/__tests__/helpers.ts    makeApi({ mcp }) override + seedMessage({ namespaceId })
backend/src/api/app.ts           +8 lines: conditional mount + BuildAppOptions.mcp override
backend/package.json             deps: @modelcontextprotocol/server, @modelcontextprotocol/node;
                                 dev: @modelcontextprotocol/client
```

No new workspace, no new process, no `shared/` edits, no storage/schema changes, no
Dockerfile changes (the backend image is rebuilt from the updated backend dependency
graph).

### 4.5 Dependencies and licence impact

- `@modelcontextprotocol/server` **2.6.0** (Apache-2.0; SDK v2 line; MCP spec
  **2026-07-28**; `engines.node >= 20`; deps `zod`, `@opentelemetry/api`,
  `@modelcontextprotocol/core`) and `@modelcontextprotocol/node` **2.1.3** (Apache-2.0;
  deps `hono`, `@hono/node-server`) — `toNodeHandler` lives there.
- `@modelcontextprotocol/fastify` **2.0.1** is **not** needed: it exists to create a
  separate Fastify app (`createMcpFastifyApp`); mounting into the existing app uses
  `createMcpHandler` + `toNodeHandler` directly (the SDK's own Fastify recipe). We write
  the Origin guard ourselves (WS-route precedent), since `allowedHosts` lists are
  localhost-oriented and wrong for arbitrary self-hosted hostnames.
- `@modelcontextprotocol/client` **2.6.0** (Apache-2.0) as a backend **devDependency**
  for tests (`Client`, `StreamableHTTPClientTransport`, `InMemoryTransport`).
- Apache-2.0 already existed in the tree; the SDK packages add Apache-2.0 entries to the
  backend runtime graph. `pnpm run notices` regenerated `THIRD-PARTY-NOTICES.md`
  (**867 packages**, same 16 terms; +6: `@modelcontextprotocol/server|node|core`,
  `@opentelemetry/api@1.10.0`, `hono`, `@hono/node-server`; none carries a `NOTICE`
  file) and `docs/THIRD-PARTY.md` records the addition. The backend is already in the
  `SHIP` set of `scripts/gen-notices.mjs`, so no script change was needed.
- `@modelcontextprotocol/sdk` 1.32.3 is the previous (v1.x) line, now bug/security fixes
  only — do not start there; `fastmcp` / `mcp-handler` are third-party frameworks with
  extra runtime deps — rejected (Appendix B).

## 5. Configuration

### 5.1 Server (two new env vars, read module-locally)

| Variable | Default | Notes |
|---|---|---|
| `MCP_ENABLED` | off | `1`/`true`/`yes`/`on` registers `/api/v1/mcp`. Booleanish parsing like `SMTP_AUTH`/`MC_TRUST_PROXY`. Off = the route does not exist |
| `MCP_ALLOW_WRITE` | off | `1` registers the 4 state-changing tools (`set_message_state`, `move_message`, `delete_message`, `rerun_analysis`); anything else = read-only |

**Deviation from rev 2:** the flags are read from `process.env` in
`backend/src/mcp/config.ts` (`mcpConfigFromEnv()`), not added to `EnvSchema`/`AppEnv` —
`AppEnv`/`core/` are the frozen contracts seam and the analysis/POP3 wave set the
precedent for module-local feature flags. `buildApp` reads the config at boot and takes
an optional `mcp` override (`BuildAppOptions.mcp`) so tests stay deterministic without
mutating `process.env`. Everything else is a code constant in v1 (not env-configurable):
body `maxChars` default 20 000 / cap 200 000; attachment cap 1 MiB; `wait_for_message`
default 30 s / cap 120 s; wake-up fallback 1 s.

### 5.2 Client (nothing to install)

| What | How |
|---|---|
| Endpoint URL | `http(s)://<mailcollect-host>/api/v1/mcp` (through the app proxy on `:3000` also works — it forwards `/api/v1`, POST included; direct to the API port is the shorter path) |
| Credential | `Authorization` header (scheme `Bearer`, value = a personal `mc_*` token). **The agent never fetches the token itself — v1 has no OAuth/self-enrollment**: an operator mints it out-of-band and puts it in the MCP host config. See "Provisioning a token" below |
| Namespace default | optional `X-MailCollect-Namespace: <slug>` header on the MCP request, or the per-call `namespace` argument |
| No token | zero-config / anonymous instances only — same access model as the web UI |

**Provisioning a token (out-of-band, once per agent).** The server never mints or returns
credentials to a caller that has none; `POST /api/v1/auth/tokens` requires an
authenticated user (`requireUser`). On a fresh instance:

1. **Have an account.** First admin: `ADMIN_EMAIL` + `ADMIN_PASSWORD` on first boot, the
   `/setup` wizard, or `mailcollect create-admin --email you@example.com --password '…'`
   (`POST /api/v1/auth/create-admin`, open only while no admin exists; later admins need
   an admin token via `--token`).
2. **Get a session credential** (10-minute JWT): log in at the UI, or
   `mailcollect auth login --base-url http://localhost:8080 --email you@example.com --password '…'`
   — the CLI prints the JWT to stdout and does **not** persist it; pass it via
   `MAILCOLLECT_TOKEN` for the next step.
3. **Mint the agent's token:** the **API tokens** card on the `/settings` page, or
   `MAILCOLLECT_TOKEN=<session JWT> mailcollect tokens create "agent" [--scopes user] [--expires <iso>]`,
   or `POST /api/v1/auth/tokens` with the session bearer and body
   `{ "label": "agent", "scopes": "user" }` (`scopes`: `user` or `admin`; optional `expiresAt`).
   The response carries the `mc_…` token in plaintext **once**; only an argon2 hash is
   stored. (Once you hold any `mc_*` token it can mint further tokens for its own user.)
4. **Configure the MCP host** with the URL and the `Authorization` header (below). The
   token is never a tool argument, never returned by a tool and not shown to the model.
   Revoke/rotate with `mailcollect tokens delete <id>` or the UI; the agent then gets the
   API's `AUTH_INVALID` envelope and the tool-error hint to mint a fresh token.

## 6. Tool catalogue

14 tools: 10 read tools always registered, 4 write tools only with `MCP_ALLOW_WRITE=1`.
Every tool takes an optional `namespace` (slug) overriding the request default. Every
tool returns `structuredContent` (validated against its `outputSchema`) **and** a
`content` text block with the same JSON — hosts differ in which they show the model;
revisit if token duplication shows up in practice.

Conventions:

- Limits mirror the REST contracts: `ListQuery.limit` 1..200 (default **20** here, vs the
  API's 50 — smaller context), `query` ≤ 300 chars, `SearchQuery.q` 1..300.
- Ordering is the API's: newest first (`receivedAt desc, id desc`).
- `404` answers pass through verbatim (`no visible message: <id>`): invisible,
  cross-namespace and missing stay indistinguishable.
- A `wait` timeout is **not** an error — a normal result
  `{ "timedOut": true, "message": null, "timeoutSeconds": N }`, mirroring CLI exit code 3.
- Errors are tool errors (`isError: true`, JSON-RPC success), never protocol errors (§6.4).

### 6.1 Read tools (always registered)

| Tool | Injected call | Input | Output |
|---|---|---|---|
| `list_messages` | `GET /api/v1/messages` | `query?`, `folder?`, `read?: all\|read\|unread`, `starred?`, `from?`, `to?`, `subject?`, `before?`, `after?` (ISO-8601 UTC), `limit?` (1–200, dflt 20), `cursor?`, `namespace?` | `{ items: MessageSummary[], nextCursor, total }` |
| `get_message` | `GET /api/v1/messages/:id` (+ `/raw` for raw) | `id`, `format?: text\|html\|raw` (dflt `text`), `maxChars?` (dflt 20000, max 200000), `includeHeaders?` (dflt true), `namespace?` | `MessageView` (below) |
| `wait_for_message` | injected `GET /api/v1/messages` (`limit: 1`) + `ctx.bus` wake | filters as `list_messages` minus `cursor`/`limit`; `timeoutSeconds?` (0–120, dflt 30), `includeBody?` (dflt true), `format?`, `maxChars?`, `namespace?` | `{ timedOut: false, message: MessageView \| MessageSummary }` or `{ timedOut: true, message: null, timeoutSeconds }` |
| `search_messages` | `GET /api/v1/search` | `q` (1–300), `limit?` (1–200, dflt 20), `namespace?` | `{ items: MessageSummary[], total, q, nextCursor: null }` |
| `get_analysis` | `GET /api/v1/messages/:id/analysis` | `id`, `namespace?` | `AnalysisOut` (below) |
| `get_screenshot` | same route | `id`, `profile?: desktop\|mobile` (dflt `desktop`), `namespace?` | MCP `image` content block (`image/png` base64) — no structuredContent |
| `get_attachment` | `GET /api/v1/messages/:id` then `/messages/:id/attachments/:attId` | `id`, `attachmentId`, `namespace?` | content blocks only: `image` (image/*), `text` (text/*, JSON, XML, CSV), or an embedded `resource` with base64 `blob` (everything else), §6.3 |
| `list_folders` | `GET /api/v1/folders` | `namespace?` | `{ items: FolderWithCount[] }` |
| `list_namespaces` | `GET /api/v1/namespaces` | — | `{ items: NamespaceView[] }` (namespaces the viewer may access) |
| `list_templates` | `GET /api/v1/templates` | `namespace?` | `{ groups: TemplateGroup[], totalGroups }`; each group's `messageIds` capped at 50 client-side (count stays exact) |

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

- `format: text` returns `textBody`. **HTML-only messages have `textBody: null`** (the
  detail route's `mimeBodies` deliberately does not fabricate a text body from HTML), so
  the handler falls back to `htmlBody`, sets `format: 'html'` and says so in a `content`
  text prefix. Never an empty body because of this.
- `format: raw` reads `/api/v1/messages/:id/raw` (`message/rfc822`, inline attachments
  included) from the inject `rawPayload` and truncates at `maxChars` like the others.
- Truncation is explicit: `body` ends with `\n…[truncated: showing <n> of <total> chars]`
  and the flags are set. The agent can raise `maxChars`, or fetch the raw/attachment
  through the API outside the context window.

**`wait_for_message` semantics** (locked to `cli/src/commands/wait.ts`, woken in-process):

1. **Backlog-first:** the first check is an immediate injected `GET /api/v1/messages?limit=1`
   with the filters. A stored match answers at once — "message arrived before the agent
   started waiting" never races.
2. Otherwise subscribe to `ctx.bus.on('message_ingested')`; on any ingest event re-run the
   same list query; a 1 s timer covers deadline bookkeeping and a safety re-check. `bus.off`
   in `finally`. **No HTTP polling**, no rate-limit spend per wait — an in-process
   advantage of serving MCP from the backend.
3. On timeout return `{ timedOut: true, message: null, timeoutSeconds }` with `isError`
   unset (the tool description points at the filters; a stale earlier message is the
   usual cause of a surprise hit — uniqueness guidance in §11.2 Q7).
4. Progress: when the client supplied `_meta.progressToken`, emit
   `notifications/progress` via `ctx.mcpReq.notify` once per tick with a counter that
   increments on every notification (`progress: 1, 2, …`, `total: ceil(timeoutSeconds)`,
   `message: "waiting …"`). That also keeps proxies from cutting a long wait: the
   response switches to SSE the moment a notification is emitted. No token → no
   notifications → the response is buffered until the tool returns; keep such waits at
   the 30 s default (proxy defaults, §7). Verified end-to-end over HTTP in the
   integration suite (`onprogress` receiving updates during a 1.3 s wait).
5. Cancellation: stop on `ctx.mcpReq.signal` abort, unsubscribe, return the `timedOut`
   shape without throwing.
6. `timeoutSeconds` cap 120 s — below Node's default `requestTimeout` (300 s) and within
   what a reverse proxy can be configured for (§7). Fractional seconds are accepted
   (the tests use 0.05–1.3 s).
7. `includeBody: false` returns only the `MessageSummary` fields (the result schema is a
   union of `MessageView` and `MessageSummary`).
8. A bus wake that lands while a lookup is in flight is remembered and re-checked as soon
   as the lookup settles (`wait.ts` `dirty` flag) — no lost wake-ups, no 1 s stall.

**`AnalysisOut`** = the `MessageAnalysisView` the route returns, with screenshot
`dataBase64` stripped:

```
linkCheckEnabled, links: LinkCheckSummary | null, compat: CompatReport | null,
spam: SpamReport | null, template: {...} | null,
screenshots: { capturedAt, available, error?,
               shots: [{ profile, mimeType, width, height }] } | null,   // no base64 here
capabilities: { linkCheck, spam, screenshots }
```

Screenshots (desktop 1280×800, mobile 390×844 PNGs per message, `jobs/screenshots.ts`)
are the only payload that could blow a context window, so the base64 never travels in the
analysis result; `get_screenshot` turns one shot into an `image` content block on demand.
When the instance has no Chromium sidecar, `capabilities.screenshots` is false and
`get_screenshot` returns `isError` with that fact.

### 6.2 Write tools (`MCP_ALLOW_WRITE=1` only)

Not registered — absent from `tools/list` — in the default read-only server, so the model
cannot even attempt them.

| Tool | Injected call | Input | Output |
|---|---|---|---|
| `set_message_state` | `PATCH /api/v1/messages/:id/state` | `id`, `read?`, `starred?`, `folderIds?` (≥ 1 required — the route enforces it), `namespace?` | `{ messageId, state }` |
| `move_message` | `GET /api/v1/folders` (resolve name/id, case-insensitive) → `GET /api/v1/messages/:id` → `PATCH …/state` | `id`, `folder`, `namespace?` | `{ messageId, folder: {id, name}, folderIds }` — labels are **additive** (union), matching `mailcollect move` |
| `delete_message` | `DELETE /api/v1/messages/:id` | `id`, `namespace?` | `{ ok: true }` — per-user soft delete |
| `rerun_analysis` | `POST /api/v1/messages/:id/analysis/rerun` | `id`, `namespace?` | `AnalysisOut` — in-flight request budget 60 s; may take seconds (link checks, Chromium) |

Why writes are opt-in: message bodies are attacker-controlled text. Against the default
server an injected instruction can at worst waste context and mislead its own run; with
writes enabled it can also delete or re-label that user's mail. The flag is set by the
operator in the server env, not by tool arguments, so injected mail text cannot turn it
on. Admin surfaces stay out either way (§2).

### 6.3 Attachments, sizes, truncation

- `get_attachment` first reads `GET /api/v1/messages/:id` (injected) to find
  `attachments[].id` and `size`. If `size > 1 MiB` (constant), return `isError: true`
  with the filename, size, cap and the two ways to get the bytes outside the model
  context: `GET /api/v1/messages/:id/attachments/:attId` with the bearer, or the
  message's `attachments.zip`.
- Otherwise fetch the bytes from the attachment route's `rawPayload` and pick a content
  block: `image/*` → `image` block; `text/*`, `*.json`, `*.xml`, `*.csv` → `text` block
  (UTF-8, lossy decode allowed, capped at `maxChars`); anything else → an embedded
  `resource` block with `uri: mailcollect://messages/<id>/attachments/<attId>`, the
  `mimeType` and the base64 `blob`.
- Caps everywhere a payload enters the model: body chars (default 20 000, max 200 000),
  attachment bytes (1 MiB), list page (≤ 200 summaries, default 20), template message ids
  (50 per group). A hostile message (huge HTML, base64-bomb raw MIME) costs at most the
  cap per call.

### 6.4 Errors

Data-path failures come back as MCP **tool errors**: `{ isError: true, content:
[{type: 'text', text}] }` (JSON-RPC success — the model reads and recovers). The
injected client maps the API error envelope (`{ error: { code, message, details } }`)
onto that text, so `code` and `message` survive; the SDK also converts a thrown
exception into the same shape, but we catch explicitly so the mapping is ours.

| Situation | Text the model sees |
|---|---|
| `AUTH_REQUIRED` (401) | `AUTH_REQUIRED: authentication required — send an Authorization header with a personal API token (scheme Bearer) …` |
| `AUTH_INVALID` / `AUTH_TOKEN_EXPIRED` (401) | `<CODE>: … check the token (mint a new one) or the namespace access` |
| `FORBIDDEN` (403) | API message verbatim (e.g. CSRF/cross-origin refusals) |
| `NOT_FOUND` (404) | API message verbatim (`no visible message: <id>`, `unknown namespace: <slug>`) — never elaborated |
| `VALIDATION` (400/422) | API message + `details` (the shared zod issues) — the model fixes its arguments |
| `RATE_LIMITED` (429) | `RATE_LIMITED: retry after <n>s` (from `Retry-After`) |
| `INTERNAL` / `UPSTREAM_UNAVAILABLE` (5xx) | API message verbatim |
| Tool argument schema violation | Produced by the SDK before the handler runs (`limit: Too big: expected number to be ≤200`) |
| `wait_for_message` timeout | **not an error**: `{ timedOut: true, message: null, timeoutSeconds }` (§6.1) |
| Auth failure at the HTTP layer (bad/expired token, cross-origin browser) | The API's standard 401/403 JSON error envelope returned by the preHandler — before MCP sees the request (no JSON-RPC response is produced) |

## 7. Protocol details, proxies, and client compatibility

- **Transport:** Streamable HTTP, stateless. POST carries JSON-RPC; the response is a
  single `application/json` body, upgrading to an SSE stream only when a tool handler
  emits a notification before its result (progress during `wait_for_message`). The
  handler serves 2025-era clients from the same factory by default.
- **Required request header:** `Accept: application/json, text/event-stream` (MCP spec;
  every standard client sends it; a bare curl must add it). `Content-Type:
  application/json` — the API's content-type contract already accepts only JSON.
- **Reverse proxies:** SSE responses need buffering off (`proxy_buffering off` /
  `X-Accel-Buffering: no` on nginx) and a read timeout ≥ the wait budget if long waits
  are used (`proxy_read_timeout` defaults to 60 s). The app proxy on `:3000` forwards
  `/api/v1` — verify it streams SSE unbuffered; document in `docs/DEPLOYMENT.md`. Default
  waits (30 s) are safe everywhere.
- **Node:** default `server.requestTimeout` 300 s is above the 120 s wait cap; no change
  needed. A waiting handler holds one request open (memory-cheap); no extra concurrency
  control in v1 beyond the 120 s cap and the global rate limit.
- **Rate limit:** the route keeps the global 500 req/min per IP budget; a wait is one
  held request, not a poll. (Injected sub-requests are the caveat in §4.3.)
- **Not offered in v1:** GET SSE streams, sessions, resumability, Tasks, resources,
  prompts, OAuth discovery / `WWW-Authenticate` challenges, cross-origin browser
  connectors. Each has a clean later path (Appendix C, §11).
- **Client check (manual):**

  ```sh
  curl -s -X POST http://127.0.0.1:8080/api/v1/mcp \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    -H "Authorization: Bearer $MC_TOKEN" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
  ```

## 8. Security

Threats considered, with the control for each:

| Threat | Control |
|---|---|
| Indirect prompt injection via email bodies | read-only default; no admin tools; no `messages/:id/release`; write tools absent unless the operator sets `MCP_ALLOW_WRITE=1`; credential is a header, never a tool argument; payload caps; tool descriptions label body content as untrusted data |
| Credential leakage | tokens only in the `Authorization` header; request logging is already disabled with URL scrubbing (`access_token=***`); no token in URLs; tools never echo request headers |
| Visibility / namespace bypass | every data path goes through the existing route handler (`resolveNamespace`, `loadScoped`, visibility rules); 404s stay indistinguishable |
| Hostile browser page (DNS rebinding, CSRF) | `Origin`-vs-`Host` guard on the route (WS-route rule); existing CSRF guard for cookie auth; CORS default deny-all and hijacked responses carry no CORS headers |
| Unauthenticated exposure | endpoint is opt-in (`MCP_ENABLED=1`); with anonymous access enabled it exposes exactly what the anonymous inbox already exposes; in team deployments anonymous is governed by visibility rules / disabled |
| Resource exhaustion | body caps (20 000 default / 200 000 max), attachment cap 1 MiB, wait cap 120 s, list limit 200, global 500 req/min/IP rate limit; no recursive or bulk operations exposed |
| Protocol churn | the SDK owns JSON-RPC/transport framing; the tool layer touches only shared contracts and injected routes |

Never expose `release` (sends real mail) or admin tools to a model; that is a v1-and-beyond
rule of this design.

## 9. Documentation and rollout

- This file becomes the reference (status → implemented, env table, tool list).
- `README.md`: "MCP" bullet next to the CLI/API description, the two env vars in the
  configuration table, a two-line "point your agent at `…/api/v1/mcp`" snippet.
- `docs/DEPLOYMENT.md`: `MCP_ENABLED` / `MCP_ALLOW_WRITE`, token minting, reverse-proxy
  notes (SSE buffering, read timeout), security posture (opt-in; anonymous exposure
  mirrors the instance).
- `ARCHITECTURE.md`: one line in the API section naming `/api/v1/mcp`.
- `docs/THIRD-PARTY.md` + regenerated `THIRD-PARTY-NOTICES.md` (Apache-2.0 SDK).
- `CHANGELOG.md` at release time (not in the feature PR). `docs/STATUS.json` is
  integrator-owned — untouched.
- Nothing to publish, no image composition change; `docker run mailcollect/mailcollect-all`
  users opt in with `-e MCP_ENABLED=1`.

Host configuration (illustrative — the values are the URL and the header; exact host
syntax moves, so check the host's docs):

```jsonc
// Streamable-HTTP-capable MCP hosts that take a URL + headers (Cursor, VS Code, …)
{
  "mcpServers": {
    "mailcollect": {
      "url": "http://localhost:8080/api/v1/mcp",
      "headers": { "Authorization": "Bearer mc_your_token_here" }
    }
  }
}
```

```sh
# Claude Code (illustrative syntax): --transport http with the token header
claude mcp add --transport http mailcollect http://localhost:8080/api/v1/mcp \
  --header "Authorization: Bearer $MC_TOKEN"
```

## 10. Verification plan

Nothing is claimed without a run artifact; every gate is run from the worktree.

1. **Unit (vitest, in `backend/src/mcp/__tests__`):**
   - `buildMcpServer` over `InMemoryTransport.createLinkedPair()` with a fake injected
     client: `tools/list` names are exactly the 10 read tools with `MCP_ALLOW_WRITE`
     unset and 14 with it set; input limits match `ListQuery` (limit ≤ 200, q ≤ 300);
   - `get_message`: text/html/raw selection, HTML-only fallback (`textBody: null` →
     `format: 'html'`), truncation boundary (`maxChars` + 1), flags, `includeHeaders`;
   - `get_analysis`: screenshot base64 never appears; template and capabilities pass
     through; `get_screenshot`: image block, error when unavailable;
   - `get_attachment`: size gate, image/text/resource routing, 404 passthrough;
   - `wait_for_message` with injected clock/bus: backlog hit answers on the first call
     (no wait), timeout returns `{timedOut:true}` (not an error), an ingest event wakes
     it and re-queries, abort signal stops it and unregisters the listener;
   - error mapping table §6.4 for each API error code; namespace arg/header/default.
2. **Route + integration (real stack, `makeApi({ envOptions: { MCP_ENABLED: true, … } })`):**
   listen on an ephemeral port, reuse `makeApi`'s `mc_*` token, drive a real `Client` +
   `StreamableHTTPClientTransport` from `@modelcontextprotocol/client` (devDependency)
   against `…/api/v1/mcp`:
   - `initialize` + `tools/list`; `list_messages`, `get_message`, `search_messages`
     against a seeded message; `get_attachment` binary via `rawPayload`;
   - `wait_for_message` answers from the backlog; a second call returns when a message is
     ingested mid-wait (storage insert + bus emit, or the SMTP listener);
   - `X-MailCollect-Namespace` header and the `namespace` argument: member sees it,
     non-member gets the 404 text, unknown slug gets `unknown namespace: <slug>`;
   - anonymous request (no token) on a zero-config instance; invalid token → 401 error
     envelope from the preHandler; `Origin: http://evil.example` → 403;
   - `MCP_ENABLED` unset → `/api/v1/mcp` is 404; `MCP_ALLOW_WRITE` unset → write tools
     absent from `tools/list`;
   - injected-call rate-limit accounting observed (records the real numbers, §4.3).
3. **Live smoke (manual, recorded into the PR):** boot `mailcollect-all` (or the backend)
   with `MCP_ENABLED=1`, `curl` `tools/list` as above, `wait_for_message` over a real
   SMTP send, and the same through a real host if available.
4. **Proxies (if the app proxy is in the path):** confirm SSE progress from
   `wait_for_message` passes the Nuxt `/api/v1` proxy unbuffered; record the result.
5. **Gates:** `pnpm -r --workspace-concurrency=1 typecheck`, `pnpm -r
   --workspace-concurrency=1 test`, `pnpm run notices:check` (after `pnpm run notices`).
   Revert harness mock report churn in `docs/reports/pkg-test` unless a refresh is
   intended.

Rough effort (estimate, not measured): ~700–1000 LOC + tests inside `backend/` (mostly
tool wrappers and their tests); no new package.

## 11. Milestones and open questions

### 11.1 Milestones

Each milestone is a reviewable PR on `feat/mcp` (or stacked PRs); M1 does not merge until
this design is accepted.

| | Scope | Done when |
|---|---|---|
| **M0** | this design doc | reviewed; open questions §11.2 resolved or explicitly deferred |
| **M1** | `MCP_ENABLED` env, route mount + origin guard + hijack, `handler.close()` drain hook, `injectedApi`, `buildMcpServer`, read tools: `list_messages`, `get_message`, `search_messages`, `wait_for_message` | unit + real-stack integration tests green; `pnpm -r typecheck` green; live curl smoke; notices regenerated (`notices:check`) |
| **M2** | `get_analysis`, `get_screenshot`, `get_attachment`, `list_folders`, `list_namespaces`, `list_templates` | unit tests for base64 stripping, attachment routing/size gate, caps; live analysis smoke |
| **M3** | `MCP_ALLOW_WRITE` tools, docs (this file flipped to implemented, README rows + bullet, `ARCHITECTURE.md` line, `DEPLOYMENT.md` proxy/security notes, `docs/THIRD-PARTY.md`) | gates green; tool list 10 / 14 asserted; image smoke with `MCP_ENABLED=1` |
| **M4** (deferred) | OAuth discovery / browser connectors, resources & prompts, Tasks extension, `compare_messages`, GET stream | only if a host/connector need appears |

### 11.2 Open questions (decisions needed at implementation time)

1. **Flag naming** — `MCP_ENABLED` / `MCP_ALLOW_WRITE` are the proposed names (booleanish
   `EnvSchema` entries, default off); rename before M1 lands if you prefer a different
   prefix or a route toggle.
2. **Anonymous MCP access** — this design mirrors the REST model (no token → anonymous
   identity, governed by visibility rules, gated by the opt-in flag). Alternative: require
   an authenticated user for every MCP call (stricter for zero-config instances, but then
   a fresh `docker run` has no account to mint a token from without `create-admin`).
   Decide before M1 lands.
3. **Wait ergonomics vs proxies** — default 30 s, cap 120 s, progress notifications keep
   proxies alive when the client asks for progress. Revisit if real hosts cut calls
   short; the spec's Tasks extension (2026-07-28) is the spec-native answer for long
   waits and a candidate for M4.
4. **Duplicate JSON in `structuredContent` + text content** (§6) — keep, or text-only
   until a host is seen to mis-render one of them.
5. **Write flag granularity** — one `MCP_ALLOW_WRITE=1` switch now; a per-tool allowlist
   is more work with no demonstrated demand.
6. **OpenAPI spec for the REST API** — Mailpit exposes `/api/v1/swagger.json`;
   MailCollect has none. Separate, useful for generic API agents and docs, not required
   for this work.
7. **Uniqueness guidance for `wait`.** Backlog-first `wait` can return a message from an
   earlier run matching loose filters. Document (and put in the tool description) the
   reliable pattern: capture `receivedAt` before triggering the flow and pass `after`, or
   use a per-run unique recipient (e.g. plus-addressing) or subject token.
8. **`compare_messages`** — would need an API-side diff (port of
   `app/shared/utils/diff.ts`, bounded LCS, MAX_DP 600) or two `get_message` calls. Not in
   v1; the agent can diff two bodies itself.

## 12. Appendix A — tool ↔ route map (verified on `main` @ v1.4.1, 2026-12-24)

| Tool | Method + path (injected) | Shared schema(s) |
|---|---|---|
| `list_messages` | `GET /api/v1/messages` | `ListQuery` → `ListResult` (`MessageSummary`) |
| `get_message` | `GET /api/v1/messages/:id`, `…/:id/raw` | `MessageDetail`; raw = `message/rfc822` (`rawPayload`) |
| `wait_for_message` | `GET /api/v1/messages?limit=1` + `ctx.bus` `message_ingested` | `ListQuery` → `MessageDetail` |
| `search_messages` | `GET /api/v1/search?q&limit` | local `SearchQuery` (q ≤ 300, limit ≤ 200) → `{items,total,q,nextCursor}` |
| `get_analysis` / `get_screenshot` / `rerun_analysis` | `GET /api/v1/messages/:id/analysis`, `POST …/analysis/rerun` | `MessageAnalysisView` (+ `LinkCheckSummary`, `CompatReport`, `SpamReport`, `ScreenshotReport`) |
| `get_attachment` | `GET /api/v1/messages/:id/attachments/:attId` | `AttachmentMeta`; bytes via `rawPayload` |
| `list_folders` | `GET /api/v1/folders` | `FolderListResponse` / `FolderWithCount` |
| `list_namespaces` | `GET /api/v1/namespaces` | `NamespaceListResponse` (not namespace-scoped) |
| `list_templates` | `GET /api/v1/templates` | `TemplateListResponse` / `TemplateGroup` |
| `set_message_state` | `PATCH /api/v1/messages/:id/state` | `MessageStatePatch` → `{messageId, state}` |
| `move_message` | `GET /api/v1/folders` + `GET /api/v1/messages/:id` + `PATCH …/state` | as above (same steps as `cli/src/commands/actions.ts` `move`) |
| `delete_message` | `DELETE /api/v1/messages/:id` | `{ ok: true }` |

Deliberately **not** mapped: `/auth/*` (except token minting outside the MCP server),
`/filters*`, `/webhooks*`, `/push/*`, `/admin/*` (incl. `/admin/namespaces`,
`/admin/settings`, `/admin/webhooks/*`, `/admin/retention/run`), `/messages/:id/release`,
`/threads`, `/ws`, `/healthz`, `/metrics`, `/auth/me/preferences`.

Also verified for §4.2/§5: `ApiTokenCreateRequest` accepts `label`, the scope enum
(`user` or `admin`, default `user`) and optional `expiresAt`; auth resolves a personal
`Authorization` bearer (`mc_*`), the `mc_at` cookie, or `?access_token=` and falls back
to the shared anonymous identity when no credential is presented; cookie-credentialed
cross-origin requests are refused by the CSRF guard in `api/auth.ts`; namespace selection
is `X-MailCollect-Namespace: <slug>` (wins) or `?namespace=<slug>`, lower-cased, absent
or `default` = the default namespace, and `resolveNamespace` answers 404 `unknown
namespace: <slug>` for unknown slugs and non-members alike.

## 13. Appendix B — dependency facts (registry + docs checked 2026-12-24)

| Package | Version | Licence | Notes |
|---|---|---|---|
| `@modelcontextprotocol/server` | **2.6.0** (published 2026-12-17) | Apache-2.0 | SDK **v2** line; implements MCP spec **2026-07-28**; `engines.node >= 20` (repo runs Node 26, root `engines >=22`); deps `zod`, `@opentelemetry/api`, `@modelcontextprotocol/core`; ~169 M downloads/month |
| `@modelcontextprotocol/node` | **2.1.3** | Apache-2.0 | `toNodeHandler` (Node `(req, res, parsedBody?)` adapter); deps `hono`, `@hono/node-server`; also hosts `localhostHostValidation` / `localhostOriginValidation` (not used — wrong for arbitrary hostnames) |
| `@modelcontextprotocol/client` | 2.6.0 | Apache-2.0 | test-only devDependency: `Client`, `StreamableHTTPClientTransport`, `InMemoryTransport.createLinkedPair()` |
| `@modelcontextprotocol/fastify` | 2.0.1 | Apache-2.0 | **not needed** — exists for `createMcpFastifyApp` (its own Fastify instance); mounting into the existing app uses `createMcpHandler` + `toNodeHandler` |
| `@modelcontextprotocol/sdk` (v1.x) | 1.32.3 | MIT | previous line, bug/security fixes only until ≥2027-01-27 — **do not start here** |
| `fastmcp` / `mcp-handler` | 4.30.x / 2.6.0 | MIT / Apache-2.0 | third-party frameworks with extra runtime deps — rejected |

SDK v2 API points this design relies on (from the v2 docs, 2026-12-24):
- Server/HTTP: `createMcpHandler(factory)` → `{ fetch, close, notify, bus }`; the factory
  runs **once per request** and receives `{ era, authInfo, requestInfo }`;
  `toNodeHandler(handler)` → `(req, res, parsedBody?)`; `authInfo` is pass-through
  (`request.raw.auth` → `ctx.http.authInfo`); the default response is a single JSON body,
  upgrading to SSE when a notification is emitted mid-call (`responseMode: 'json'|'sse'`
  pins it); `handler.close()` aborts in-flight exchanges; 2025-era clients are served
  statelessly from the same factory.
- Tools: `new McpServer({ name, version })`, `registerTool(name, { description,
  inputSchema, outputSchema }, handler)` with zod v4 schemas (import `z` from
  `@mailcollect/shared` — pnpm strict `node_modules` forbids a direct `zod` import);
  tool errors = `{ content, isError: true }` (thrown errors are converted to the same);
  `structuredContent` + `outputSchema` for structured results; progress via
  `ctx.mcpReq._meta?.progressToken` + `ctx.mcpReq.notify({ method:
  'notifications/progress', params })`; cancellation via `ctx.mcpReq.signal`;
  `logger` option for SDK diagnostics. `ProtocolError` / `ProtocolErrorCode` replace v1's
  `McpError` / `ErrorCode`.
- Client (tests): `new Client({ name, version })` +
  `new StreamableHTTPClientTransport(url)` (attach the Authorization header through the
  transport's request-init option); `InMemoryTransport.createLinkedPair()` for unit tests.
- Spec framing: an MCP server is an OAuth *resource server* in the spec's model; SDK
  helpers exist for OAuth discovery (`requireBearerAuth`, metadata routers), which v1
  deliberately does not use — MailCollect's tokens are issuer-static `mc_*` bearers.

## 14. Appendix C — alternatives considered

- **stdio sidecar package `@mailcollect/mcp` + npm (rev 1 of this doc, dropped):** requires
  installing something per host (Node/`npx`, a Docker wrapper, or a checkout), adds a
  second distribution channel (npm publish, build pipeline, scope ownership), and
  duplicates the API client. Its only advantage — working without network access to the
  server — is irrelevant for a tool whose whole job is talking to that server. Dropped
  once it was pointed out that the MCP layer can simply live in the API server.
- **Separate MCP container/sidecar calling the REST API over HTTP:** same wrapper, extra
  deployable. Rejected.
- **REST + OpenAPI bridge (what Mailpit's maintainer points at):** generic bridges
  cannot express backlog-first wait, context-window-safe truncation, analysis summaries
  without base64, or image/attachment content blocks — which is where the value is.
- **Direct `storage` calls in tools (skipping `app.inject`):** faster on paper, but
  duplicates route logic (visibility, namespace, validation) or forces a refactor of
  `api/routes/messages.ts`; rejected for v1, kept as the fallback if the injected
  rate-limit accounting (§4.3) ever binds.
- **In-band write tools by default:** rejected — untrusted mail content must not be able
  to mutate anything without an operator opt-in.

## 15. Appendix D — implementation checklist

- [x] `backend/src/mcp/config.ts`: `MCP_ENABLED`, `MCP_ALLOW_WRITE` (booleanish, default
      false) + caps/timings; `backend/src/contracts.ts` / `core/config.ts` untouched
- [x] `backend/package.json`: deps `@modelcontextprotocol/server`, `@modelcontextprotocol/node`;
      devDependency `@modelcontextprotocol/client`
- [x] `backend/src/mcp/*` (config, errors, result, schemas, format, api, wait, server, tools)
      and `backend/src/api/routes/mcp.ts`
- [x] `backend/src/api/app.ts`: conditional mount + `mcp` test override; `handler.close()`
      via an `onClose` hook (`index.ts` untouched)
- [x] `backend/src/mcp/__tests__/tools.test.ts` + `backend/src/api/__tests__/mcp.test.ts`
      (helpers extended: `makeApi({ mcp })`, `seedMessage({ namespaceId })`)
- [x] `pnpm run notices` + `docs/THIRD-PARTY.md` — `notices:check` green
- [x] docs: `docs/MCP.md`, `README.md` (env rows + bullet + test count),
      `docs/DEPLOYMENT.md` (flag, token, proxy notes, security posture), `ARCHITECTURE.md`
- [ ] `CHANGELOG.md` at release time (not in the feature PR)
- [x] untouched on purpose: `shared/`, `backend/src/storage/**`, `docs/STATUS.json`,
      Dockerfiles, `scripts/gen-notices.mjs`

## 16. Implementation record (2026-12-24)

Landed on `feat/mcp` (PR #2) on top of the design commit.

### What was built

- `backend/src/mcp/`: `config.ts`, `errors.ts`, `result.ts`, `schemas.ts`, `format.ts`,
  `api.ts`, `wait.ts`, `server.ts`, `tools/{types,messages,analysis,attachments,organize}.ts`,
  `__tests__/tools.test.ts`.
- `backend/src/api/routes/mcp.ts` (route + origin guard + hijack + auth scope),
  `backend/src/api/app.ts` (conditional mount + `BuildAppOptions.mcp` test override),
  `backend/src/api/__tests__/mcp.test.ts`, `backend/src/api/__tests__/helpers.ts`
  (`makeApi({ mcp })`, `seedMessage({ namespaceId })`).
- Dependencies: `@modelcontextprotocol/server@2.6.0`, `@modelcontextprotocol/node@2.1.3`
  (backend deps) and `@modelcontextprotocol/client@2.6.0` (backend **devDependency** —
  tests only, not in the shipped graph).
- Notices: `THIRD-PARTY-NOTICES.md` **861 → 867 packages**, same 16 terms (+
  `@modelcontextprotocol/core`, `@modelcontextprotocol/node`, `@modelcontextprotocol/server`,
  `@opentelemetry/api@1.10.0`, `hono`, `@hono/node-server`); none of the new packages
  carries a `NOTICE` file. `docs/THIRD-PARTY.md` records the addition.

### Deviations from the design above

1. `MCP_ENABLED` / `MCP_ALLOW_WRITE` are read from `process.env` in
   `backend/src/mcp/config.ts` instead of `EnvSchema`/`AppEnv` (§5.1) — `AppEnv`/`core/`
   is the frozen contracts seam and module-local flags follow the analysis/POP3
   precedent. `buildApp` takes an optional `mcp` override (`BuildAppOptions.mcp`) so tests
   stay deterministic without mutating `process.env`.
2. `wait_for_message` timeout result is `{ timedOut: true, message: null, timeoutSeconds }`
   (one output schema for both branches; a hit is `{ timedOut: false, message }`).
   `timeoutSeconds` accepts fractional values (tests use 0.05–1.3 s).
3. Progress notifications carry a counter (`progress: 1, 2, …`,
   `total: ceil(timeoutSeconds)`), strictly increasing per the spec even if two ticks land
   in the same second.
4. A wake that arrives while a lookup is in flight sets a `dirty` flag and re-checks as
   soon as the lookup settles (`wait.ts`) — no lost wake-up, no 1 s stall (found by a
   unit test, fixed).
5. `registerMcpRoute` is mounted from `app.ts` at root scope (`app.all('/api/v1/mcp')`)
   with the Origin guard inside the handler; `handler.close()` runs from an `onClose`
   hook (no `index.ts` change).
6. Anonymous access works on the MCP endpoint exactly like the REST API (Q2 resolved:
   zero-config instances stay usable; `MCP_ENABLED` is the operator control; an invalid
   credential still answers the API 401 envelope).
7. `@modelcontextprotocol/fastify` is not used (as designed); `@modelcontextprotocol/client`
   is a devDependency (the real SDK client drives the integration suite).

### Verification (run 2026-12-24 from the worktree)

- `pnpm --filter @mailcollect/backend typecheck` → clean (`tsc --noEmit`).
- `pnpm --filter @mailcollect/backend exec vitest run src/mcp/__tests__/tools.test.ts`
  → **33 passed** (config/format helpers, tools/list gating 10/14, list/search/get/raw,
  HTML-only fallback, truncation boundary, 404/validation/auth/rate-limit/5xx mapping,
  analysis base64 stripping, screenshot image block + missing error, attachment
  image/text/resource routing + size gate, folders/namespaces/templates cap, wait
  backlog / includeBody:false / timeout / bus wake / progress, write-tool mutations and
  write-off rejection).
- `pnpm --filter @mailcollect/backend exec vitest run src/api/__tests__/mcp.test.ts`
  → **10 passed** against the real stack (temp SQLite + committed `buildApp` + real HTTP
  listen + real `StreamableHTTPClientTransport`): disabled route 404; tools/list; 401
  `AUTH_INVALID` and cross-origin 403 envelopes via raw fetch; read surface over HTTP;
  visibility 404 passthrough; wait backlog / live wake on ingest / timeout; SSE progress
  notifications; namespace arg + request header + non-member/unknown 404s; anonymous
  zero-config; write gating and all four write tools.
- `pnpm --filter @mailcollect/backend test` → 33 files, **444 passed** (43 new MCP tests;
  the PostgreSQL suite self-skips without `MC_TEST_PG_URL` — no storage change).
- `pnpm run notices:check` → green (`THIRD-PARTY-NOTICES.md: 867 packages, 16 license
  terms`).
- **Live smoke** (`node --import tsx src/index.ts` with `MCP_ENABLED=1 MCP_ALLOW_WRITE=1`,
  temp `DATA_DIR`, admin bootstrap, HTTP 18291 / SMTP 11226): admin login →
  `POST /auth/tokens` `mc_*` token → SDK client `tools/list` (14 tools) →
  `wait_for_message` woken by a **real SMTP message** → `list_messages`, `get_message`,
  `search_messages`, `get_analysis`, `list_folders`, `list_namespaces`, `list_templates`
  → `move_message`, `set_message_state`, `rerun_analysis`, `delete_message` → raw
  `POST /api/v1/mcp` `tools/list` → 200 (SSE stream) with the required `Accept` header →
  invalid token → 401 `AUTH_INVALID` envelope. All steps asserted ("SMOKE OK"); server
  torn down and port closed.

### Residual notes

- Injected calls re-run the route hooks (including the global rate limiter): one tool
  call is 1 outer POST + 1–4 injected requests. Not exercised past the 500 req/min
  budget; the fallback (direct storage calls for hot tools) remains as documented (§4.3).
- `get_screenshot` / screenshot capabilities were exercised on an instance **without**
  the Chromium sidecar (`capabilities.screenshots=false` → documented error); a live
  Chromium run is left to the `analysis` compose profile.
- Not run here: PostgreSQL suite (self-skipped), Docker image build (Dockerfiles
  untouched), host-specific MCP clients (none available — the SDK client covers the
  protocol).
- M4 items unchanged: OAuth discovery / browser connectors, resources & prompts, Tasks
  extension, `compare_messages`, GET SSE stream.
