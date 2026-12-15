// WebSocket route (ARCHITECTURE §3: GET /ws — message_ingested, state_changed,
// rule_changed). Auth happens in the standard preHandler lifecycle: Bearer
// header, mc_at cookie, or ?access_token= for browser clients that cannot set
// headers on the upgrade. Anonymous connections are allowed — the zero-config
// inbox gets live push too.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { WebSocket } from '@fastify/websocket'
import type { ApiContext } from '../context.js'
import { viewerOf } from '../auth.js'

export function registerWsRoute(app: FastifyInstance, ctx: ApiContext): void {
  const { hub } = ctx

  const handler = (socket: WebSocket, req: FastifyRequest): void => {
    const viewer = viewerOf(req)
    const unregister = hub.register(
      {
        send: (text: string) => socket.send(text),
        close: (code?: number, reason?: string) => socket.close(code, reason),
        getReadyState: () => socket.readyState,
      },
      {
        userId: viewer.userId,
        role: viewer.role,
        anonymous: viewer.kind === 'anonymous',
      },
    )
    ctx.metrics.wsConnections.set(hub.size)
    socket.on('close', () => {
      unregister()
      ctx.metrics.wsConnections.set(hub.size)
    })
    socket.on('error', () => {
      // supervisor-safe: a broken socket never propagates (§6)
      unregister()
      ctx.metrics.wsConnections.set(hub.size)
    })
    socket.send(JSON.stringify({ type: 'hello', ok: true }))
  }

  // Both mount points: /ws (canonical) and /api/v1/ws (API-prefix alias).
  app.get('/ws', { websocket: true }, handler)
  app.get('/api/v1/ws', { websocket: true }, handler)
}
