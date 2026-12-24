import { requireAuthed } from '../../../utils/auth'
import { db } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  return { items: db().webhooks.filter(w => w.ownerUserId === user.id) }
})
