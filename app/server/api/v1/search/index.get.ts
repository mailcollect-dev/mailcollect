import type { ListResult } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { fail } from '../../../utils/http'
import { paginate, scopedMessages } from '../../../utils/query'
import { toSummary } from '../../../utils/mappers'

// FTS-scoped search in the real backend; substring match here (visibility applies).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const q = getQuery(event)
  const query = typeof q.q === 'string' ? q.q.trim() : ''
  if (!query) fail('VALIDATION', 'Query parameter "q" is required')
  const all = scopedMessages(user, { query, folder: typeof q.folder === 'string' ? q.folder : undefined })
  const { slice, next } = paginate(all, 50)
  return { items: slice.map(m => toSummary(m, user.id)), nextCursor: next, total: all.length }
})
