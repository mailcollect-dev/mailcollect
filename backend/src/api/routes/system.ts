// System routes: healthz + metrics (PROJECT_NOTES: Operations). Mounted both
// at the root (container probes) and under /api/v1 (API-prefix parity).
//
// L4 backlog — /metrics gating: PROJECT_NOTES Operations keeps metrics
// "Optional Prometheus metrics endpoint (`/metrics`) … off by default" and
// ARCHITECTURE §3 lists `GET /metrics (optional, Prometheus text)` next to the
// explicitly-unauth healthz — the spec never mandates auth, so with no
// METRICS_TOKEN set the endpoint stays open (zero-config parity, and the
// harness asserts bare GET /metrics). When METRICS_TOKEN is set (read in
// app.ts), every /metrics request must present `Authorization: Bearer
// <METRICS_TOKEN>` (scraper mode) or authenticate as an admin (session/API
// token mode). healthz stays unauthenticated per ARCHITECTURE.
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { constantTimeEquals } from '../auth.js'

export function registerSystemRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const healthz = async (_req: FastifyRequest, reply: FastifyReply) => {
    const h = await ctx.storage.health()
    return reply.code(h.ok ? 200 : 503).send(h)
  }

  const metrics = async (_req: FastifyRequest, reply: FastifyReply) => {
    // Snapshot gauges at scrape time — cheap on SQLite, off the request path.
    try {
      const stats = await ctx.storage.files.registryStats()
      ctx.metrics.storeBytes.set(stats.bytes)
    } catch {
      // store stats are best-effort; metrics must never 500 because of them
    }
    ctx.metrics.wsConnections.set(ctx.hub.size)
    return reply.header('content-type', ctx.metrics.registry.contentType).send(await ctx.metrics.registry.metrics())
  }

  // METRICS_TOKEN gate (see header): runs after the global auth preHandler, so
  // req.viewer is resolved; the token bearer itself passed auth as anonymous
  // (auth.ts bearerPassthrough) and is verified here in constant time.
  const token = (process.env.METRICS_TOKEN ?? '').trim() || ctx.metricsToken
  const metricsGuard: preHandlerHookHandler[] = token
    ? [
        async (req: FastifyRequest) => {
          const header = req.headers.authorization
          const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined
          if (bearer && constantTimeEquals(bearer, token)) return
          if (req.viewer.kind === 'user' && req.viewer.role === 'admin') return
          if (req.viewer.kind === 'user') {
            throw new ApiError(403, 'FORBIDDEN', 'metrics require the METRICS_TOKEN bearer or an admin session')
          }
          throw new ApiError(401, 'AUTH_REQUIRED', 'metrics endpoint is protected: send "Authorization: Bearer <METRICS_TOKEN>" or authenticate as an admin')
        },
      ]
    : []

  app.get('/healthz', healthz)
  app.get('/api/v1/healthz', healthz)
  app.get('/metrics', { preHandler: metricsGuard }, metrics)
  app.get('/api/v1/metrics', { preHandler: metricsGuard }, metrics)
}
