import { z } from 'zod'
import type { Folder } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { fail, parseBody } from '../../../utils/http'
import { db, nextId } from '../../../utils/store'

const CreateFolder = z.object({ name: z.string().min(1).max(100) })

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const body = await parseBody(event, CreateFolder)
  const d = db()
  if (d.folders.some(f => f.userId === user.id && f.name.toLowerCase() === body.name.toLowerCase())) {
    fail('CONFLICT', 'A folder with this name already exists')
  }
  const folder = { id: nextId(`f_${user.id}`), userId: user.id, name: body.name, system: false }
  d.folders.push(folder)
  return { id: folder.id, name: folder.name, system: folder.system }
})
