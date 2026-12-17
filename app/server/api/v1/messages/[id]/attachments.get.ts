import { AttachmentMeta, type z } from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { isVisibleTo } from '../../../../utils/visibility'

// Not in the REST contract itself (detail already embeds attachments) — kept as a
// convenience mirror of MessageDetail.attachments for direct linking.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  return msg.attachments.map(a => ({
    id: a.id,
    filename: a.filename,
    mimeType: a.mimeType,
    size: Math.round(a.dataB64.length * 3 / 4),
  }))
})
