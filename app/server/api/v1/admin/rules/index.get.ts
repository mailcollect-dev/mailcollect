import type { VisibilityRule } from '@mailcollect/shared'
import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  return { items: db().rules }
})
