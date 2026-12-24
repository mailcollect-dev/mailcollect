import { DEFAULT_PUSH_CRITERIA, PushSubscribeRequest } from '@mailcollect/shared'
import { requireAuthed } from '../../../utils/auth'
import { parseBody } from '../../../utils/http'
import { pushSubsDb } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const body = await parseBody(event, PushSubscribeRequest)
  const subs = pushSubsDb()
  const existing = subs.find(s => s.endpoint === body.endpoint)
  const criteria = body.criteria ?? existing?.criteria ?? DEFAULT_PUSH_CRITERIA
  if (existing) {
    existing.userId = user.id
    existing.p256dh = body.keys.p256dh
    existing.auth = body.keys.auth
    existing.criteria = criteria
  } else {
    subs.push({ userId: user.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, criteria })
  }
  return { ok: true, endpoint: body.endpoint, criteria }
})
