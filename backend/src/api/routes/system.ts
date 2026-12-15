// System routes: healthz + metrics (PROJECT_NOTES: Operations). Mounted both
// at the root (container probes) and under /api/v1 (API-prefix parity).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ApiContext } from '../context.js'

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

  app.get('/healthz', healthz)
  app.get('/api/v1/healthz', healthz)
  app.get('/metrics', metrics)
  app.get('/api/v1/metrics', metrics)
}
