import type { FolderUnreadCounts } from '#shared/types'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'
import { scopedMessages } from '../../../utils/query'

// Contract shape (real backend parity): { counts, totals } keyed by FOLDER ID
// for every folder including the system ones. `counts` = unread, `totals` = total.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const d = db()
  const counts: Record<string, number> = {}
  const totals: Record<string, number> = {}
  for (const f of d.folders.filter(x => x.userId === user.id)) {
    const msgs = scopedMessages(user, { folder: f.system ? f.name.toLowerCase() : f.id })
    totals[f.id] = msgs.length
    counts[f.id] = msgs.filter(m => !d.states[user.id]?.[m.id]?.read).length
  }
  return { counts, totals }
})
