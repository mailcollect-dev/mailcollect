import { requireAuthed } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const id = getRouterParam(event, 'id') ?? ''
  const d = db()
  const idx = d.webhooks.findIndex(w => w.id === id && w.ownerUserId === user.id)
  if (idx < 0) fail('NOT_FOUND', `no such webhook: ${id}`)
  d.webhooks.splice(idx, 1)
  return { ok: true }
})
