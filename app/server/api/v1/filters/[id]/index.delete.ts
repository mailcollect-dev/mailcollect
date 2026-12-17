import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const idx = d.filters.findIndex(f => f.id === id && f.userId === user.id)
  if (idx === -1) fail('NOT_FOUND', 'Filter not found')
  d.filters.splice(idx, 1)
  return { ok: true }
})
