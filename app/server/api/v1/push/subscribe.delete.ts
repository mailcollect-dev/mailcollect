import { PushUnsubscribeRequest } from '@mailcollect/shared'
import { requireAuthed } from '../../../utils/auth'
import { parseBody } from '../../../utils/http'
import { pushSubsDb } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const body = await parseBody(event, PushUnsubscribeRequest)
  const subs = pushSubsDb()
  const before = subs.length
  const remaining = subs.filter(s => !(s.userId === user.id && s.endpoint === body.endpoint))
  subs.splice(0, subs.length, ...remaining)
  return { ok: true, removed: remaining.length < before }
})
