import type { FolderUnreadCounts } from '#shared/types'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'
import { scopedMessages } from '../../../utils/query'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const d = db()
  const unread = (folder: string) =>
    scopedMessages(user, { folder }).filter(m => !d.states[user.id]?.[m.id]?.read).length
  const counts: Record<string, number> = {
    inbox: unread('inbox'),
    starred: unread('starred'),
    archive: unread('archive'),
  }
  for (const f of d.folders.filter(x => x.userId === user.id && !x.system)) {
    counts[f.id] = unread(f.id)
  }
  return { counts }
})
