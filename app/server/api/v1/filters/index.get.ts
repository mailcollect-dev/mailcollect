import type { MessageFilter } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  return {
    items: db()
      .filters.filter(f => f.userId === user.id)
      .sort((a, b) => a.order - b.order),
  }
})
