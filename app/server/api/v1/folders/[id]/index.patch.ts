import { z } from 'zod'
import type { Folder } from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'

const RenameFolder = z.object({ name: z.string().min(1).max(100) })

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const folder = db().folders.find(f => f.id === id && f.userId === user.id)
  if (!folder) fail('NOT_FOUND', 'Folder not found')
  if (folder.system) fail('VALIDATION', 'System folders cannot be renamed')
  const body = await parseBody(event, RenameFolder)
  folder.name = body.name
  return { id: folder.id, name: folder.name, system: folder.system }
})
