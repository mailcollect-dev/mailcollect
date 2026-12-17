import type { MessageDetail } from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { toDetail } from '../../../../utils/mappers'
import { isVisibleTo } from '../../../../utils/visibility'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg) fail('NOT_FOUND', 'Message not found')
  if (!isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found (hidden by visibility rules)')
  if (db().states[user.id]?.[msg.id]?.deleted) fail('NOT_FOUND', 'Message deleted for this user')
  return toDetail(msg, user.id)
})
