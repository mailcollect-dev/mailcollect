import type { MessageSummary } from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db, stateFor } from '../../../../utils/store'
import { toSummary } from '../../../../utils/mappers'
import { isVisibleTo } from '../../../../utils/visibility'
import { emitLive } from '../../../../utils/live'

// Soft-delete for the calling user only (notes: per-user soft deletion).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  stateFor(user.id, msg.id).deleted = true
  emitLive({ type: 'state_changed', messageId: msg.id })
  return toSummary(msg, user.id)
})
