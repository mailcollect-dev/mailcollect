// Folder routes — per-user folders (labels with multi-assignment). System
// folders (Inbox/Starred/Archive) are protected: rename is a no-op in storage,
// delete is refused here with FORBIDDEN (PROJECT_NOTES: Folder Model).
import type { FastifyInstance } from 'fastify'
import { z } from '@mailcollect/shared'
import type { ApiContext } from '../context.js'
import { ApiError } from '../errors.js'
import { viewerOf } from '../auth.js'
import { parseInput } from '../validate.js'

const NameBody = z.object({ name: z.string().min(1).max(100) })
const IdParams = z.object({ id: z.string().min(1).max(200) })

export function registerFolderRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { storage } = ctx

  app.get('/folders', async (req) => {
    const viewer = viewerOf(req)
    // Self-healing: any identity that predates its system folders gets them now.
    await storage.folders.ensureSystemFolders(viewer.userId)
    const [folders, counts] = await Promise.all([
      storage.folders.listFolders(viewer.userId),
      storage.folders.folderCounts(viewer.userId),
    ])
    return {
      items: folders.map((f) => ({ ...f, count: counts[f.id] ?? 0 })),
    }
  })

  // Unread + total message counts per folder id (app sidebar badges).
  // Contract addition requested by the app client (useFolders consumes
  // { counts }); `totals` added so the unread badge and row counts share one
  // visibility-scoped query. Both maps are keyed by folder id.
  app.get('/folders/counts', async (req) => {
    const viewer = viewerOf(req)
    await storage.folders.ensureSystemFolders(viewer.userId)
    return storage.folders.folderCountsDetailed(viewer.userId)
  })

  app.post('/folders', async (req, reply) => {
    const viewer = viewerOf(req)
    const { name } = parseInput(NameBody, req.body, 'folder')
    const folder = await storage.folders.createFolder(viewer.userId, name)
    reply.code(201)
    return folder
  })

  app.patch('/folders/:id', async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'folder id')
    const { name } = parseInput(NameBody, req.body, 'folder')
    const existing = await storage.folders.findFolder(viewer.userId, id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such folder: ${id}`)
    if (existing.system) throw new ApiError(403, 'FORBIDDEN', 'system folders cannot be renamed')
    const renamed = await storage.folders.renameFolder(viewer.userId, existing.id, name)
    if (!renamed) throw new ApiError(404, 'NOT_FOUND', `no such folder: ${id}`)
    return renamed
  })

  app.delete('/folders/:id', async (req) => {
    const viewer = viewerOf(req)
    const { id } = parseInput(IdParams, req.params, 'folder id')
    const existing = await storage.folders.findFolder(viewer.userId, id)
    if (!existing) throw new ApiError(404, 'NOT_FOUND', `no such folder: ${id}`)
    if (existing.system) throw new ApiError(403, 'FORBIDDEN', 'system folders cannot be deleted')
    await storage.folders.deleteFolder(viewer.userId, existing.id)
    return { ok: true }
  })
}
