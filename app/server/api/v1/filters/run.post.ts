import type { FiltersRunResult } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'
import { applyFiltersForUser } from '../../../utils/visibility'

// "Run filters on existing messages" (notes: retroactive application).
// integ-fix2 L1: the backend owns this payload — {messagesProcessed,
// messagesChanged, filtersApplied} (shared FiltersRunResult). The invented
// {applied} shape is gone in both mock and client, so the toast never lies.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const d = db()
  let messagesProcessed = 0
  let messagesChanged = 0
  let filtersApplied = 0
  for (const msg of d.messages) {
    messagesProcessed += 1
    const fired = applyFiltersForUser(msg, user.id)
    if (fired > 0) {
      messagesChanged += 1
      filtersApplied += fired
    }
  }
  return { messagesProcessed, messagesChanged, filtersApplied } satisfies FiltersRunResult
})
