// Search route — FTS via the SearchProvider seam, visibility-scoped inside
// storage (PROJECT_NOTES: Search). Returns full MessageSummary rows in index
// order; state is the caller's own.
import type { FastifyInstance } from 'fastify'
import { z } from '@mailcollect/shared'
import type { MessageSummary } from '@mailcollect/shared'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { viewerOf } from '../auth.js'
import { resolveNamespace } from '../namespaces.js'
import { coerceQuery, parseInput } from '../validate.js'

const SearchQuery = z.object({
  q: z.string().min(1).max(300),
  limit: z.number().int().min(1).max(200).default(50),
})

export function registerSearchRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx

  app.get('/search', async (req) => {
    const q = parseInput(
      SearchQuery,
      coerceQuery(req.query as Record<string, string | string[] | undefined>, { numbers: ['limit'] }),
      'search query',
    )
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const ids = await storage.search.search(viewer.userId, q.q, q.limit, ns.id)
    const items: MessageSummary[] = []
    for (const id of ids) {
      const [detail, state] = await Promise.all([
        storage.messages.getDetail(id),
        storage.messages.state(viewer.userId, id),
      ])
      if (!detail || (detail.namespaceId ?? 'default') !== ns.id) continue
      items.push({
        id: detail.id,
        receivedAt: detail.receivedAt,
        from: detail.from,
        to: detail.to,
        subject: detail.subject,
        snippet: detail.snippet,
        hasAttachments: detail.attachments.length > 0,
        size: detail.size,
        read: state?.read ?? false,
        starred: state?.starred ?? false,
        folderIds: state?.folderIds ?? [],
      })
    }
    // ListResult contract: search pages carry an explicit nextCursor (single
    // page here — the caller narrows via q/limit), never an absent field.
    return { items, total: items.length, q: q.q, nextCursor: null }
  })
}
