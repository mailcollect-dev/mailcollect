import { destroySession } from '../../../utils/auth'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  destroySession(event)
  return { ok: true }
})
