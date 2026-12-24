import { requireAuthed } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const id = getRouterParam(event, 'id') ?? ''
  const hook = db().webhooks.find(w => w.id === id && w.ownerUserId === user.id)
  if (!hook) fail('NOT_FOUND', `no such webhook: ${id}`)
  return { items: db().deliveries.filter(x => x.webhookId === id) }
})
