import type { ListResult } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { parseListQuery } from '../../../utils/http'
import { paginate, scopedMessages } from '../../../utils/query'
import { toSummary } from '../../../utils/mappers'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const q = parseListQuery(event)
  const all = scopedMessages(user, q)
  const { slice, next } = paginate(all, q.limit, q.cursor)
  return { items: slice.map(m => toSummary(m, user.id)), nextCursor: next, total: all.length }
})
