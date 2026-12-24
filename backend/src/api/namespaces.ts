// Request-scoped namespace resolution (post-v1 "Multiple Inboxes / Namespaces").
//
// Clients pick a namespace with the `X-MailCollect-Namespace: <slug>` header
// (CLI --namespace sets it) or a `namespace=<slug>` query parameter; absent /
// 'default' means the always-present default namespace. A namespace the viewer
// cannot access (non-admin, non-default, no membership) answers 404 so its
// existence never leaks.
import type { FastifyRequest } from 'fastify'
import type { NamespaceView } from '@mailcollect/shared'
import type { ApiContext } from './context.js'
import { ApiError } from './errors.js'
import { viewerOf } from './auth.js'

export const DEFAULT_NAMESPACE_SLUG = 'default'

/** Raw requested slug (header wins over query). */
export function requestedNamespaceSlug(req: FastifyRequest): string {
  const header = req.headers['x-mailcollect-namespace']
  const fromHeader = Array.isArray(header) ? header[0] : header
  const query = (req.query as Record<string, unknown> | undefined)?.namespace
  const fromQuery = Array.isArray(query) ? query[0] : query
  const raw = typeof fromHeader === 'string' && fromHeader.trim()
    ? fromHeader
    : typeof fromQuery === 'string' && fromQuery.trim()
      ? fromQuery
      : DEFAULT_NAMESPACE_SLUG
  return raw.trim().toLowerCase()
}

/** Resolve + authorize the request namespace. */
export async function resolveNamespace(ctx: ApiContext, req: FastifyRequest): Promise<NamespaceView> {
  const viewer = viewerOf(req)
  const slug = requestedNamespaceSlug(req)
  const ns = await ctx.storage.namespaces.getBySlug(slug)
  if (!ns) throw new ApiError(404, 'NOT_FOUND', `unknown namespace: ${slug}`)
  const allowed = viewer.role === 'admin' || ns.isDefault || (await ctx.storage.namespaces.isMember(viewer.userId, ns.id))
  if (!allowed) throw new ApiError(404, 'NOT_FOUND', `unknown namespace: ${slug}`)
  return ns
}
