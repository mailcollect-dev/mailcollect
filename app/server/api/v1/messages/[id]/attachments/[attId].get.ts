import { currentUser } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'
import { isVisibleTo } from '../../../../../utils/visibility'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const attId = getRouterParam(event, 'attId')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  const att = msg.attachments.find(a => a.id === attId)
  if (!att) fail('NOT_FOUND', 'Attachment not found')
  setResponseHeader(event, 'content-type', att.mimeType)
  setResponseHeader(event, 'content-disposition', `attachment; filename="${att.filename}"`)
  return Buffer.from(att.dataB64, 'base64')
})
