import { requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db, namespacesDb } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const id = getRouterParam(event, 'id') ?? ''
  if (!namespacesDb().some(n => n.id === id)) fail('NOT_FOUND', `no such namespace: ${id}`)
  const d = db() as unknown as { namespaceMembers?: Record<string, string[]> }
  return { userIds: d.namespaceMembers?.[id] ?? [] }
})
