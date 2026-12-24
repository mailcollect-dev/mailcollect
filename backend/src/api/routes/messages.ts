// Message routes — list/detail/raw/attachments/soft-delete/state/release.
// Visibility is the storage layer's compiled-rule predicate (query-time truth,
// PROJECT_NOTES: Rule Evaluation Timing); messages the caller cannot see are
// reported as 404 so rule state never leaks a message's existence.
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { simpleParser } from 'mailparser'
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
import { resolveNamespace } from '../namespaces.js'
import { coerceQuery, parseInput } from '../validate.js'
import { buildZip, zipEntryName } from '../zip.js'
import { analysisRuntimeFromEnv, buildAnalysisView, runMessageAnalysis } from '../../jobs/analysis.js'

const IdParams = z.object({ id: z.string().min(1).max(200) })
const AttachmentParams = z.object({ id: z.string().min(1).max(200), attId: z.string().min(1).max(200) })

export function registerMessageRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage, bus } = ctx

  // Namespace-aware visibility: the request namespace must match the message's
  // namespace (messages of another namespace answer 404, same as invisible ones).
  async function loadScoped(req: FastifyRequest, id: string): Promise<LoadedMessage | null> {
    const ns = await resolveNamespace(ctx, req)
    const viewer = viewerOf(req)
    const loaded = await loadVisible(storage, viewer.userId, id)
    if (!loaded || (loaded.parsed.namespaceId ?? 'default') !== ns.id) return null
    return loaded
  }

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
    const ns = await resolveNamespace(ctx, req)
    return storage.messages.list(viewerOf(req).userId, q, ns.id)
  })

  app.get('/messages/:id', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    const { parsed, state } = loaded
    // textBody / htmlBody come from the raw MIME (parity item 8), not the
    // derived search row: multipart text+html must surface the decoded
    // text/plain AND the html, and an html-only message must NOT get an
    // HTML-derived textBody (simpleParser fabricates `text` from html in that
    // case — we only trust it when a real text/plain part exists in the raw).
    const bodies = await mimeBodies(storage, parsed.rawPath, parsed.bodyText)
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
      textBody: bodies.textBody,
      htmlBody: bodies.htmlBody,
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
    const loaded = await loadScoped(req, id)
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
    const loaded = await loadScoped(req, id)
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

  // Download-all-as-zip (Mailpit parity: attachment previews).
  app.get('/messages/:id/attachments.zip', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    const attachments = loaded.parsed.attachments
    if (attachments.length === 0) throw new ApiError(404, 'NOT_FOUND', 'message has no attachments')
    const used = new Set<string>()
    const entries: { name: string; data: Buffer }[] = []
    for (const att of attachments) {
      let abs: string
      try {
        abs = storage.files.absolute(att.path)
      } catch {
        continue
      }
      let data: Buffer
      try {
        data = await readFile(abs)
      } catch {
        continue
      }
      entries.push({ name: zipEntryName(att.filename, used), data })
    }
    if (entries.length === 0) throw new ApiError(404, 'NOT_FOUND', 'attachment payloads missing on disk')
    const zip = buildZip(entries)
    reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="${sanit(`${id}-attachments.zip`)}"`)
    return reply.send(zip)
  })

  // Async analysis (Mailpit parity): link check, HTML compat, spam, screenshots.
  app.get('/messages/:id/analysis', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    return buildAnalysisView(storage, id, analysisRuntimeFromEnv(), viewerOf(req).userId)
  })

  // Per-message rerun (analysis panel button): recompute every configured step.
  app.post('/messages/:id/analysis/rerun', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    const runtime = analysisRuntimeFromEnv()
    await runMessageAnalysis(storage, loaded.parsed, runtime)
    return buildAnalysisView(storage, id, runtime, viewerOf(req).userId)
  })

  // Template groups (post-v1 template detection): visible messages grouped by
  // template id, newest group first; groups with a single message are omitted.
  app.get('/templates', async (req) => {
    const viewer = viewerOf(req)
    const ns = await resolveNamespace(ctx, req)
    const groups = await storage.messages.listTemplateGroups(viewer.userId, ns.id)
    return { groups }
  })

  app.delete('/messages/:id', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
    if (!loaded) throw new ApiError(404, 'NOT_FOUND', `no visible message: ${id}`)
    await storage.messages.softDelete(viewer.userId, id)
    bus.emit('state_changed', { userId: viewer.userId, messageId: id })
    return { ok: true }
  })

  app.patch('/messages/:id/state', async (req) => {
    const { id } = parseInput(IdParams, req.params, 'message id')
    const patch = parseInput(MessageStatePatch, req.body, 'state patch')
    const viewer = viewerOf(req)
    const loaded = await loadScoped(req, id)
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
    const loaded = await loadScoped(req, id)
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
    const ns = await resolveNamespace(ctx, req)
    // One page of recent visible messages in the requested namespace; the frontend owns the toggle.
    const page = await storage.messages.list(viewer.userId, { ...q, limit: Math.min(200, q.limit) }, ns.id)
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

/**
 * Decode text/plain and text/html parts straight from the stored raw MIME.
 * simpleParser synthesises `.text` from HTML when no text/plain part exists —
 * that must not become textBody (parity item 8), so a genuine text/plain part
 * is confirmed by scanning the raw's Content-Type header lines (line-start
 * anchored; a body line that merely looks like the header is a benign false
 * positive that keeps a textBody which already existed). Parse failure (broken
 * raw) falls back to the derived search-row text with htmlBody null.
 */
async function mimeBodies(
  storage: ApiContext['storage'],
  rawPath: string,
  fallbackText: string,
): Promise<{ textBody: string | null; htmlBody: string | null }> {
  try {
    const raw = await storage.files.readRaw(rawPath)
    const p = await simpleParser(raw)
    const html = typeof p.html === 'string' && p.html.trim() !== '' ? p.html : null
    const hasPlain = /^\s*content-type:\s*text\/plain\b/im.test(raw.toString('latin1'))
    const text = typeof p.text === 'string' && p.text.trim() !== '' && (hasPlain || !html) ? p.text : ''
    return { textBody: text.trim() !== '' ? text : null, htmlBody: html }
  } catch {
    return { textBody: fallbackText.trim() !== '' ? fallbackText : null, htmlBody: null }
  }
}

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
