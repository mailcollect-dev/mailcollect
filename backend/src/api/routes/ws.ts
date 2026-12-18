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

  // WH-05: cross-origin WebSocket upgrades are refused. Browsers always send
  // Origin on a WS handshake; SameSite=Lax already keeps mc_at off cross-site
  // upgrades in modern browsers, but an explicit check also closes the
  // query-token-in-URL + hostile-page combination and any Lax exception.
  // Non-browser clients (CLI, server proxies) send no Origin and pass.
  // Enforced inside the handler (throwing from a preHandler on a websocket
  // route strands the upgrade socket — @fastify/websocket limitation), so a
  // hostile page gets a socket that immediately closes with 4403 and
  // receives zero events.
  const crossOrigin = (req: FastifyRequest): boolean => {
    const origin = req.headers.origin
    if (!origin) return false
    let host: string | undefined
    try {
      host = new URL(origin).host
    } catch {
      host = undefined
    }
    return host !== req.headers.host
  }

  const handler = (socket: WebSocket, req: FastifyRequest): void => {
    if (crossOrigin(req)) {
      socket.close(4403, 'cross-origin websocket refused')
      return
    }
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
