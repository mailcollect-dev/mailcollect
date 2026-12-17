import { MessageStatePatch, type MessageSummary } from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, stateFor } from '../../../../utils/store'
import { toSummary } from '../../../../utils/mappers'
import { isVisibleTo } from '../../../../utils/visibility'
import { emitLive } from '../../../../utils/live'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  const patch = await parseBody(event, MessageStatePatch)
  const st = stateFor(user.id, msg.id)
  if (patch.read !== undefined) st.read = patch.read
  if (patch.starred !== undefined) st.starred = patch.starred
  if (patch.folderIds !== undefined) {
    const owned = new Set(db().folders.filter(f => f.userId === user.id).map(f => f.id))
    for (const fid of patch.folderIds) {
      if (!owned.has(fid)) fail('VALIDATION', `Unknown folder id: ${fid}`)
    }
    st.folderIds = patch.folderIds
  }
  emitLive({ type: 'state_changed', messageId: msg.id })
  return toSummary(msg, user.id)
})
