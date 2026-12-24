import { NamespaceCreateRequest } from '@mailcollect/shared'
import type { NamespaceView } from '@mailcollect/shared'
import { requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { namespacesDb } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const body = await parseBody(event, NamespaceCreateRequest)
  const all = namespacesDb()
  if (all.some(n => n.slug === body.slug)) fail('CONFLICT', `namespace slug already exists: ${body.slug}`)
  for (const d of body.recipientDomains) {
    const owner = all.find(n => n.recipientDomains.includes(d))
    if (owner) fail('CONFLICT', `recipient domain ${d} is already mapped to namespace ${owner.slug}`)
  }
  const created: NamespaceView = {
    id: `ns_${all.length + 1}`,
    slug: body.slug,
    name: body.name,
    recipientDomains: body.recipientDomains,
    isDefault: false,
    createdAt: new Date().toISOString(),
  }
  all.push(created)
  setResponseStatus(event, 201)
  return created
})
