import { requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { namespacesDb } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const id = getRouterParam(event, 'id') ?? ''
  const all = namespacesDb()
  const index = all.findIndex(n => n.id === id)
  if (index < 0) fail('NOT_FOUND', `no such namespace: ${id}`)
  if (all[index]!.isDefault) fail('CONFLICT', 'the default namespace cannot be deleted')
  all.splice(index, 1)
  return { ok: true }
})
