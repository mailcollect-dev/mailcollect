// Message routes — list/detail/raw/attachments/soft-delete/state/release.
// Visibility is the storage layer's compiled-rule predicate (query-time truth,
// PROJECT_NOTES: Rule Evaluation Timing); messages the caller cannot see are
// reported as 404 so rule state never leaks a message's existence.
import { createReadStream } from 'node:fs'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  ListQuery,
  MessageStatePatch,
  MessageReleaseRequest,
  type MessageDetail,
  z,
} from '@mailcollect/shared'
import type { StoredMessageMeta, UserStateRow } from '../../contracts.js'
import { isValidCursor } from '../../storage/index.js'
import type { ParsedMessage } from '../../storage/message.store.js'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { requireAdmin, viewerOf } from '../auth.js'
import { coerceQuery, parseInput } from '../validate.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })
const AttachmentParams = z.object({ id: z.string().min(1).max(200), attId: z.string().min(1).max(200) })

export function registerMessageRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage, bus } = ctx

  app.get('/messages', async (req) => {
    const q = parseInput(
      ListQuery,
      coerceQuery(req.query as Record<string, string | string[] | undefined>, {
        numbers: ['limit'],
        booleans: ['starred'],
      }),
      'list query',
    )
    if (q.cursor !== undefined && !isValidCursor(q.cursor)) {
      throw new ApiError(400, 'VALIDATION', 'invalid cursor')
    }
    return storage.messages.list(viewerOf(req).userId, q)
  })

  app.get('/messages/:id', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    const { parsed, state } = loaded
    const detail: MessageDetail = {
      id: parsed.id,
      receivedAt: parsed.receivedAt,
      from: parsed.from,
      to: parsed.to,
      subject: parsed.subject,
      snippet: parsed.snippet,
      hasAttachments: parsed.attachments.length > 0,
      size: parsed.size,
      read: state?.read ?? false,
      starred: state?.starred ?? false,
      folderIds: state?.folderIds ?? [],
      cc: parsed.cc,
      bcc: parsed.bcc,
      messageId: parsed.messageId,
      inReplyTo: parsed.inReplyTo,
      references: parsed.references,
      // textBody comes from the derived search row; htmlBody is not persisted
      // separately yet — GET /messages/:id/raw is the full-MIME escape hatch
      // until the smtp wave adds parsed parts to storage.
      textBody: parsed.bodyText || null,
      htmlBody: null,
      headers: Object.entries(parsed.headers).map(([name, value]) => ({ name, value })),
      attachments: parsed.attachments.map((a) => ({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
      })),
    }
    return detail
  })

  app.get('/messages/:id/raw', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    let raw: Buffer
    try {
      raw = await storage.files.readRaw(loaded.parsed.rawPath)
    } catch {
      throw new ApiError(404, 'NOT_FOUND', `raw payload missing on disk: ${id}`)
    }
    return reply
      .header('content-type', 'message/rfc822')
      .header('content-disposition', `attachment; filename="${sanit(id)}.eml"`)
      .send(raw)
  })

  app.get('/messages/:id/attachments/:attId', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id, attId } = parseInput(AttachmentParams, req.params, 'attachment id')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    const att = loaded.parsed.attachments.find((a) => a.id === attId)
    if (!att) throw new ApiError(404, 'NOT_FOUND', `no such attachment: ${attId}`)
    let abs: string
    try {
      abs = storage.files.absolute(att.path)
    } catch {
      throw new ApiError(404, 'NOT_FOUND', `attachment payload missing on disk: ${attId}`)
    }
    reply
      .header('content-type', att.mimeType || 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${sanit(att.filename)}"`)
    return reply.send(createReadStream(abs))
  })

  app.delete('/messages/:id', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    await storage.messages.softDelete(viewer.userId, id)
    bus.emit('state_changed', { userId: viewer.userId, messageId: id })
    return { ok: true }
  })

  app.patch('/messages/:id/state', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const patch = parseInput(MessageStatePatch, req.body, 'state patch')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    if (patch.read === undefined && patch.starred === undefined && patch.folderIds === undefined) {
      throw new ApiError(422, 'VALIDATION', 'state patch needs at least one of read/starred/folderIds')
    }
    await storage.messages.setState(viewer.userId, id, patch)
    bus.emit('state_changed', { userId: viewer.userId, messageId: id })
    return { messageId: id, state: await storage.messages.state(viewer.userId, id) }
  })

  // Release = forward (new envelope) or replay (original). Admin-only until a
  // per-message "release grant" model exists; delivery belongs to the relay
  // wave — the injected Releaser answers 503 UPSTREAM_UNAVAILABLE until then.
  app.post('/messages/:id/release', { preHandler: [requireAdmin] }, async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const body = parseInput(MessageReleaseRequest, req.body, 'release request')
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    ctx.metrics.releases.inc({ mode: body.mode, outcome: 'attempt' })
    try {
      if (body.mode === 'forward') await ctx.releaser.forward(loaded.parsed, body.to)
      else await ctx.releaser.replay(loaded.parsed)
      ctx.metrics.releases.inc({ mode: body.mode, outcome: 'ok' })
      await storage.admin.logAudit({
        actorUserId: viewer.userId,
        action: `message.release.${body.mode}`,
        targetType: 'message',
        targetId: id,
        detail: body.mode === 'forward' ? { to: body.to } : undefined,
      })
      return { ok: true, mode: body.mode }
    } catch (err) {
      ctx.metrics.releases.inc({ mode: body.mode, outcome: 'failed' })
      await storage.admin.logAudit({
        actorUserId: viewer.userId,
        action: `message.release.${body.mode}`,
        targetType: 'message',
        targetId: id,
        detail: { failed: true, error: err instanceof Error ? err.message : String(err) },
      })
      throw err
    }
  })

  // ---------------- threads (server-assisted grouping, §9.4) ----------------

  app.get('/threads', async (req) => {
    const q = parseInput(
      ListQuery,
      coerceQuery(req.query as Record<string, string | string[] | undefined>, {
        numbers: ['limit'],
        booleans: ['starred'],
      }),
      'threads query',
    )
    if (q.cursor !== undefined && !isValidCursor(q.cursor)) {
      throw new ApiError(400, 'VALIDATION', 'invalid cursor')
    }
    const viewer = viewerOf(req)
    // One page of recent visible messages; the frontend owns the toggle.
    const page = await storage.messages.list(viewer.userId, { ...q, limit: Math.min(200, q.limit) })
    const details = await Promise.all(page.items.map((item) => storage.messages.getDetail(item.id)))
    const detailById = new Map<string, StoredMessageMeta>()
    const idByMessageId = new Map<string, string>()
    for (const d of details) {
      if (!d) continue
      detailById.set(d.id, d)
      if (d.messageId) idByMessageId.set(d.messageId, d.id)
    }

    const memo = new Map<string, string>()
    function rootOf(id: string, seen: ReadonlySet<string>): string {
      const cached = memo.get(id)
      if (cached) return cached
      const d = detailById.get(id)
      let result = id
      if (d) {
        const chain = [...(d.inReplyTo ? [d.inReplyTo] : []), ...d.references]
        for (const ref of chain) {
          const pid = idByMessageId.get(ref)
          if (pid && pid !== id && !seen.has(pid)) {
            result = rootOf(pid, new Set(seen).add(id))
            break
          }
        }
      }
      memo.set(id, result)
      return result
    }

    interface ThreadRow { id: string; subject: string; messageIds: string[]; count: number; receivedAt: string }
    const threads = new Map<string, ThreadRow>()
    for (const item of page.items) {
      const root = rootOf(item.id, new Set([item.id]))
      const t =
        threads.get(root) ??
        {
          id: root,
          subject: detailById.get(root)?.subject ?? item.subject,
          messageIds: [],
          count: 0,
          receivedAt: item.receivedAt,
        }
      t.messageIds.push(item.id)
      t.count += 1
      if (item.receivedAt < t.receivedAt) t.receivedAt = item.receivedAt
      threads.set(root, t)
    }
    return {
      items: Array.from(threads.values()).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
      total: threads.size,
    }
  })
}

// ---------------- helpers ----------------

interface LoadedMessage {
  parsed: ParsedMessage
  state: UserStateRow | null
}

async function loadVisible(
  storage: ApiContext['storage'],
  userId: string,
  id: string,
): Promise<LoadedMessage | null> {
  const parsed = await storage.messages.getParsed(id)
  if (!parsed) return null
  if (!(await storage.messages.visibleTo(userId, id))) return null
  const state = await storage.messages.state(userId, id)
  return { parsed, state }
}

function sanit(name: string): string {
  return name.replace(/["\\\r\n]/g, '_').slice(0, 120) || 'file'
}
