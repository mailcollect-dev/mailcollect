import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { isVisibleTo } from '../../../../utils/visibility'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8')
  return msg.raw
})
