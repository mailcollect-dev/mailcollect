import { requireAdmin } from '../../../../utils/auth'
import { namespacesDb } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  return { items: namespacesDb() }
})
