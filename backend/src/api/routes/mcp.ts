// MCP endpoint — Streamable HTTP (MCP SDK v2) mounted on the existing API app
// at /api/v1/mcp. Registered only when MCP_ENABLED is on (app.ts decides).
//
// The route lives under the same /api/v1 surface as every other route: the
// global authenticate preHandler resolves the caller (personal mc_* token /
// JWT / cookie / anonymous) before this handler runs. The resolved scope (raw
// Authorization/Cookie headers + default namespace) rides through the SDK's
// pass-through `authInfo` into the per-request server factory; tools call the
// app's own route handlers in-process via app.inject().
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createMcpHandler, type AuthInfo } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import type { ApiContext } from '../context.js'
import { viewerOf } from '../auth.js'
import { ApiError } from '../errors.js'
import { requestedNamespaceSlug } from '../namespaces.js'
import { buildMcpServer } from '../../mcp/server.js'
import type { ApiScope } from '../../mcp/api.js'

const SCOPE_KEY = 'mailcollect.scope'

interface ScopeExtra extends ApiScope {
  namespace: string
}

/** Cross-origin browser requests are refused (same rule as the WS route):
 *  a present Origin whose host differs from the request Host is hostile-page
 *  traffic (DNS rebinding / CSRF surface). Non-browser MCP clients send no
 *  Origin and pass; the API's CORS default is deny-all anyway. */
function isCrossOrigin(req: FastifyRequest): boolean {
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

/** Build the SDK pass-through authInfo carrying the resolved caller scope. */
export function authInfoForRequest(req: FastifyRequest): AuthInfo {
  const viewer = viewerOf(req)
  const authorization = req.headers.authorization
  const cookie = req.headers.cookie
  const scope: ScopeExtra = {
    namespace: requestedNamespaceSlug(req),
    ...(typeof authorization === 'string' && authorization ? { authorization } : {}),
    ...(typeof cookie === 'string' && cookie ? { cookie } : {}),
  }
  return {
    // The authenticate preHandler already verified the caller; this is pure
    // pass-through — the value is never sent anywhere except the in-process
    // app.inject() call, which re-authenticates from the forwarded headers.
    token: '',
    clientId: viewer.kind === 'user' ? viewer.userId : 'anonymous',
    scopes: viewer.kind === 'user' ? [viewer.role] : [],
    extra: { [SCOPE_KEY]: scope },
  }
}

export function scopeFromAuthInfo(authInfo: AuthInfo | undefined): ApiScope {
  const extra = (authInfo?.extra as Record<string, unknown> | undefined)?.[SCOPE_KEY] as ScopeExtra | undefined
  if (!extra) return { namespace: 'default' }
  return {
    namespace: typeof extra.namespace === 'string' && extra.namespace ? extra.namespace : 'default',
    ...(extra.authorization ? { authorization: extra.authorization } : {}),
    ...(extra.cookie ? { cookie: extra.cookie } : {}),
  }
}

export interface RegisterMcpRouteOptions {
  /** Register the state-changing tools (MCP_ALLOW_WRITE=1). */
  allowWrite: boolean
}

export function registerMcpRoute(app: FastifyInstance, ctx: ApiContext, opts: RegisterMcpRouteOptions): void {
  const handler = createMcpHandler(
    (requestContext) =>
      buildMcpServer({
        app,
        ctx,
        scope: scopeFromAuthInfo(requestContext.authInfo),
        allowWrite: opts.allowWrite,
      }),
    {
      onerror: (err) => app.log.error({ err: err.message }, 'mcp handler error'),
    },
  )
  const nodeHandler = toNodeHandler(handler, {
    onerror: (err) => app.log.error({ err: err.message }, 'mcp node adapter error'),
  })

  app.all('/api/v1/mcp', async (request, reply) => {
    if (isCrossOrigin(request)) {
      throw new ApiError(403, 'FORBIDDEN', 'cross-origin MCP request refused')
    }
    const raw = request.raw as typeof request.raw & { auth?: AuthInfo }
    raw.auth = authInfoForRequest(request)
    reply.hijack()
    try {
      await nodeHandler(raw, reply.raw, request.body ?? undefined)
    } catch (err) {
      app.log.error({ err: err instanceof Error ? err.message : String(err) }, 'mcp route failed')
      if (!reply.raw.writableEnded) reply.raw.end()
    }
  })

  app.addHook('onClose', async () => {
    await handler.close()
  })
}
