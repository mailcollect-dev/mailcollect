import { NamespaceUpdateRequest } from '@mailcollect/shared'
import { requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { namespacesDb } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const id = getRouterParam(event, 'id') ?? ''
  const body = await parseBody(event, NamespaceUpdateRequest)
  const all = namespacesDb()
  const ns = all.find(n => n.id === id)
  if (!ns) fail('NOT_FOUND', `no such namespace: ${id}`)
  if (body.recipientDomains) {
    for (const d of body.recipientDomains) {
      const owner = all.find(n => n.id !== id && n.recipientDomains.includes(d))
      if (owner) fail('CONFLICT', `recipient domain ${d} is already mapped to namespace ${owner.slug}`)
    }
    ns.recipientDomains = body.recipientDomains
  }
  if (body.name !== undefined) ns.name = body.name
  return ns
})
