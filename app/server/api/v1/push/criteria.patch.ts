import { PushCriteriaPatch } from '@mailcollect/shared'
import { requireAuthed } from '../../../utils/auth'
import { parseBody } from '../../../utils/http'
import { pushSubsDb } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const body = await parseBody(event, PushCriteriaPatch)
  let updated = 0
  for (const sub of pushSubsDb()) {
    if (sub.userId === user.id) {
      sub.criteria = body.criteria
      updated++
    }
  }
  return { updated, criteria: body.criteria }
})
