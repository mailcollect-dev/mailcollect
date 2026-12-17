import type { Folder } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  return db()
    .folders.filter(f => f.userId === user.id)
    .map(f => ({ id: f.id, name: f.name, system: f.system }))
})
