// buildApp — the Fastify assembly point. Everything is dependency-injected
// (storage handles, bus, rules engine, hub, releaser) so tests run the real
// stack on a temp SQLite file and the harness can stand up an ephemeral
// instance with fixture seed.
//
// Layout decision (noted for the report): the WS hub and its bus fan-out live
// in api/ this wave because upgrade auth and per-user visibility of pushes are
// api concerns; src/realtime/ remains the integrator's fold-in point later.
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import type { AppEnv } from '../contracts.js'
import type { StorageHandles } from '../storage/index.js'
import { InProcessEventBus, DefaultRulesEngine, type GroupMembershipResolver } from '../core/index.js'
import { emailFromMeta, type ApiContext } from './context.js'
import { WsHub } from './hub.js'
import { UnavailableReleaser, type Releaser } from './releaser.js'
import type { RetentionRunner } from './retention.js'
import { createMetrics } from './metrics.js'
import { registerAuth, viewerOf } from './auth.js'
import { setErrorHandlers } from './errors.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerMessageRoutes } from './routes/messages.js'
import { registerFolderRoutes } from './routes/folders.js'
import { registerFilterRoutes, registerIngestFilters } from './routes/filters.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerAdminRoutes } from './routes/admin.js'
import { registerNamespaceRoutes } from './routes/namespaces.js'
import { registerPersonalWebhookRoutes } from './routes/webhooks.js'
import { registerPushRoutes } from './routes/push.js'
import { registerWsRoute } from './routes/ws.js'
import { registerMcpRoute } from './routes/mcp.js'
import { registerSystemRoutes } from './routes/system.js'
import { mcpConfigFromEnv, type McpConfig } from '../mcp/config.js'
import { LiveRing, registerLiveRoutes, wireLiveRing } from './live.js'

export interface BuildAppOptions {
  env: AppEnv
  storage: StorageHandles
  bus?: InProcessEventBus
  rules?: DefaultRulesEngine
  hub?: WsHub
  releaser?: Releaser
  /** Jobs RetentionWorker handle (POST /admin/retention/run); optional, see api/retention.ts. */
  retentionRunner?: RetentionRunner
  /** MCP endpoint config override (tests); default comes from MCP_ENABLED / MCP_ALLOW_WRITE. */
  mcp?: McpConfig
  logger?: FastifyBaseLogger
}

export interface ApiBundle {
  app: FastifyInstance
  bus: InProcessEventBus
  hub: WsHub
  rules: DefaultRulesEngine
  metrics: ReturnType<typeof createMetrics>
  ctx: ApiContext
  refreshGroups: () => Promise<void>
}

export async function buildApp(options: BuildAppOptions): Promise<ApiBundle> {
  const { env, storage } = options
  const logger = options.logger
  const bus = options.bus ?? new InProcessEventBus({ warn: (obj, msg) => logger?.warn(obj, msg ?? 'bus') })
  const hub = options.hub ?? new WsHub()
  // Ring buffer backing GET /live/events (polling fallback for the WS hub).
  const liveRing = new LiveRing()
  const releaser: Releaser = options.releaser ?? new UnavailableReleaser()
  const metrics = createMetrics()

  // Sync group-membership snapshot for the pure rules engine; refreshed after
  // any group mutation and at startup (engine resolver must stay sync).
  const groupSnapshot = new Map<string, readonly string[]>()
  const refreshGroups = async (): Promise<void> => {
    const groups = await storage.admin.listGroups()
    groupSnapshot.clear()
    for (const g of groups) groupSnapshot.set(g.id, [...g.memberIds])
  }
  const resolveGroupMembers: GroupMembershipResolver = (groupId) => groupSnapshot.get(groupId) ?? []
  const rules =
    options.rules ?? new DefaultRulesEngine({ logger: { warn: (obj, msg) => logger?.warn(obj, msg ?? 'rules') }, resolveGroupMembers })

  const groupIdsFor = (userId: string): string[] => {
    const out: string[] = []
    for (const [groupId, members] of groupSnapshot) {
      if (members.includes(userId)) out.push(groupId)
    }
    return out
  }

  await refreshGroups()

  const ctx: ApiContext = { env, storage, bus, rules, hub, releaser, metrics, refreshGroups, groupIdsFor,
    ...(options.retentionRunner ? { retentionRunner: options.retentionRunner } : {}),
    // L4 backlog: /metrics bearer gate. METRICS_TOKEN is read from process.env
    // (AppEnv is the frozen contracts seam — same fallback the POP3/SMTP waves
    // used for POP3_*/SMTP_TLS_*). PROJECT_NOTES Operations keeps the endpoint
    // "Optional ... (`/metrics`): messages received, store size, webhook queue
    // depth — off by default" and ARCHITECTURE §3 lists `GET /metrics (optional,
    // Prometheus text)` beside the explicitly-unauth `GET /healthz` — the spec
    // never requires scrape-time auth, so an unset/empty token keeps /metrics
    // open: zero-config stays zero-config. Setting the token gates it.
    metricsToken: (process.env.METRICS_TOKEN ?? '').trim() || undefined,
  }

  const app = Fastify({
    // Fastify v5: a pre-built logger goes in `loggerInstance`; `logger` only
    // accepts false or a pino config object (passing an instance throws at boot).
    ...(logger
      ? { loggerInstance: logger }
      : { logger: env.NODE_ENV === 'test' ? false : { level: process.env.LOG_LEVEL ?? 'info' } }),
    // Default request logging prints the raw URL — WS/browser auth puts a JWT
    // in ?access_token= which would land verbatim in logs (critic M2). We log
    // ourselves with the token scrubbed.
    disableRequestLogging: true,
    trustProxy: false,
  })

  const scrubUrl = (url: string): string => url.replace(/([?&])access_token=[^&]*/gi, '$1access_token=***')
  app.addHook('onRequest', (req, _reply, done) => {
    app.log.info(
      { req: { method: req.method, url: scrubUrl(req.url), id: req.id, remoteAddress: req.ip } },
      'incoming request',
    )
    done()
  })
  app.addHook('onResponse', (req, reply, done) => {
    app.log.info(
      { req: { id: req.id }, res: { statusCode: reply.statusCode }, responseTime: reply.elapsedTime },
      'request completed',
    )
    done()
  })

  setErrorHandlers(app, logger ?? { error: () => undefined })

  // L2 backlog (content-type contract): the JSON API accepts application/json
  // bodies only. Fastify v5's built-in text/plain parser would let a
  // text/plain body reach the zod layer as a raw string (critic observed a
  // misleading 422 VALIDATION on POST /auth/login). Removing the parser makes
  // unknown media types fail in the content-type stage with Fastify's native
  // FST_ERR_CTP_INVALID_MEDIA_TYPE (415), which errors.ts maps to the
  // UNSUPPORTED_MEDIA_TYPE envelope. JSON parse errors (FST_ERR_CTP_INVALID_
  // JSON_BODY, 400) keep flowing to the VALIDATION envelope untouched.
  app.removeContentTypeParser('text/plain')

  // healthz/metrics/ws exemptions: set route config before the rate-limit
  // plugin's own onRoute hook sees the route (hooks run in add order).
  app.addHook('onRoute', (routeOptions) => {
    const url = routeOptions.url ?? ''
    if (url.includes('healthz') || url.includes('metrics') || url === '/ws' || url === '/api/v1/ws') {
      routeOptions.config = { ...(routeOptions.config ?? {}), rateLimit: false }
    }
  })

  // CORS (pentest PT-01, 2026-12-18): `origin: true, credentials: true`
  // reflected ANY origin with credentials — a malicious page could
  // credentialed-fetch and READ the logged-in user's data (proven in a real
  // browser, docs/reports/pentest/). Default is now NO cross-origin access.
  // Nothing in the product needs it: the browser UI is same-origin via the
  // Nitro proxy (:3000), the CLI is not a browser. Operators that host their
  // own frontend elsewhere allowlist explicitly: MC_CORS_ORIGINS is a
  // comma-separated origin list.
  const allowedCorsOrigins = (process.env.MC_CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  await app.register(cors, {
    origin: allowedCorsOrigins.length ? allowedCorsOrigins : false,
    credentials: true,
  })

  // Baseline security headers (pentest PT-05): the API returns JSON only —
  // nosniff stops any browser from ever treating it as a document, DENY stops
  // framing, no-referrer stops URL leakage. HSTS/CSP are TLS/frontend
  // concerns documented in docs/DEPLOYMENT.md (terminate TLS in front).
  app.addHook('onSend', (_req, reply, payload, done) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('x-frame-options', 'DENY')
    reply.header('referrer-policy', 'no-referrer')
    done(null, payload)
  })

  // NB: no errorResponseBuilder — @fastify/rate-limit v11 THROWS the builder's
  // return value verbatim (bare object, no statusCode/name), which would fall
  // through setErrorHandler as 500 INTERNAL. The plugin's native error carries
  // statusCode 429 + retry-after header; errors.ts maps it to the RATE_LIMITED
  // envelope (verified against a live limiter — docs/reports/critic-backend H1).
  await app.register(rateLimit, {
    global: true,
    max: 500,
    timeWindow: '1 minute',
  })
  await app.register(websocket)
  registerAuth(
    app,
    storage.users,
    env.JWT_SECRET,
    // The METRICS_TOKEN bearer is a route-scoped credential (checked in
    // routes/system.ts); the auth layer must not reject it as a bad JWT, so it
    // gets a passthrough here and authenticates nothing beyond /metrics.
    // accessTtl (integ-fix2 M1): JWT_ACCESS_TTL env override for the access
    // token lifetime — configurable so token-expiry/refresh flows are testable
    // against a live server (e.g. JWT_ACCESS_TTL=60).
    {
      ...(ctx.metricsToken ? { bearerPassthrough: ctx.metricsToken } : {}),
      ...(env.JWT_ACCESS_TTL ? { accessTtl: env.JWT_ACCESS_TTL } : {}),
    },
  )

  // /api/v1 surface (ARCHITECTURE §3). system routes self-mount both prefixes.
  registerSystemRoutes(app, ctx)
  app.register(
    async (api) => {
      registerAuthRoutes(api, ctx)
      registerMessageRoutes(api, ctx)
      registerFolderRoutes(api, ctx)
      registerFilterRoutes(api, ctx)
      registerSearchRoutes(api, ctx)
      registerNamespaceRoutes(api, ctx)
      registerPersonalWebhookRoutes(api, ctx)
      registerPushRoutes(api, ctx)
      registerAdminRoutes(api, ctx)
      registerLiveRoutes(api, ctx, liveRing)
    },
    { prefix: '/api/v1' },
  )
  registerWsRoute(app, ctx)

  // MCP endpoint (MCP_ENABLED): served by this app at /api/v1/mcp; off = no route.
  const mcp = options.mcp ?? mcpConfigFromEnv()
  if (mcp.enabled) registerMcpRoute(app, ctx, { allowWrite: mcp.allowWrite })

  wireRealtime(ctx)
  wireLiveRing(ctx, liveRing)
  registerIngestFilters(ctx)

  await app.ready()
  return { app, bus, hub, rules, metrics, ctx, refreshGroups }
}

// ---------------- realtime fan-out ----------------
// message_ingested -> per-user MessageSummary push, only for users the
// query-time visibility rules admit; state_changed -> the affected user's
// connections; rule_changed -> everyone (clients re-fetch).

function wireRealtime(ctx: ApiContext): void {
  const { bus, hub, storage, rules } = ctx

  bus.on('message_ingested', async ({ meta }) => {
    ctx.metrics.messagesReceived.inc()
    // VH-03: fan-out must use the message's own namespace (rules + access).
    // Previously default-namespace rules were applied to every message, leaking
    // non-default namespace summaries to anonymous/default-allowed users.
    const namespaceId = meta.namespaceId ?? 'default'
    const rulesList = await storage.admin.listRules(namespaceId)
    const email = emailFromMeta(meta)
    const summary = {
      id: meta.id,
      receivedAt: meta.receivedAt,
      from: meta.from,
      to: meta.to ?? [],
      subject: meta.subject ?? '',
      snippet: meta.snippet ?? '',
      hasAttachments: (meta.attachments?.length ?? 0) > 0,
      size: meta.size ?? 0,
      read: false,
      starred: false,
      folderIds: [] as string[],
    }
    const accessCache = new Map<string, boolean>()
    const canAccess = async (client: { userId: string; role: 'admin' | 'user' }): Promise<boolean> => {
      if (client.role === 'admin') return true
      let allowed = accessCache.get(client.userId)
      if (allowed === undefined) {
        allowed = await storage.namespaces.canUserAccess(client.userId, namespaceId)
        accessCache.set(client.userId, allowed)
      }
      return allowed
    }
    await hub.broadcastWhereAsync({ type: 'message_ingested', message: summary }, async (client) => {
      if (!(await canAccess(client))) return false
      const viewer = client.anonymous
        ? ({ kind: 'anonymous' } as const)
        : ({ kind: 'user', userId: client.userId, isAdmin: client.role === 'admin', groupIds: ctx.groupIdsFor(client.userId) } as const)
      return rules.isVisible(email, rulesList, viewer)
    })
  })

  bus.on('state_changed', ({ userId, messageId }) => {
    hub.broadcast(userId, { type: 'state_changed', messageId })
  })

  bus.on('rule_changed', () => {
    hub.broadcastAll({ type: 'rule_changed' })
  })
}

export { viewerOf }
