import { buildMockZip, uniqueZipName } from '../../../../utils/zip'

// Mock "download all attachments" (.zip): same route contract as the backend.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id') ?? 'message'
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  if (!msg.attachments.length) fail('NOT_FOUND', 'Message has no attachments')
  const used = new Set<string>()
  const entries = msg.attachments.map(a => ({
    name: uniqueZipName(a.filename, used),
    data: Buffer.from(a.dataB64, 'base64'),
  }))
  const zip = buildMockZip(entries)
  setHeader(event, 'content-type', 'application/zip')
  setHeader(event, 'content-disposition', `attachment; filename="${id}-attachments.zip"`)
  return zip
})
