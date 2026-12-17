import type { Folder } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { scopedMessages } from '../../../utils/query'
import { db } from '../../../utils/store'

// Contract shape (real backend parity): { items: [Folder & { count }] } where
// count = total messages visible in that folder view (Inbox excludes archived).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  return {
    items: db()
      .folders.filter(f => f.userId === user.id)
      .map(f => ({
        id: f.id,
        name: f.name,
        system: f.system,
        count: scopedMessages(user, { folder: f.system ? f.name.toLowerCase() : f.id }).length,
      })),
  }
})
