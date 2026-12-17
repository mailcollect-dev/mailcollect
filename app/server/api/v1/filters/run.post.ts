import type { FiltersRunResult } from '#shared/types'
import { currentUser } from '../../../utils/auth'
import { fail } from '../../../utils/http'
import { db } from '../../../utils/store'
import { applyFiltersForUser } from '../../../utils/visibility'

// "Run filters on existing messages" (notes: retroactive application).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const d = db()
  let applied = 0
  for (const msg of d.messages) {
    if (applyFiltersForUser(msg, user.id)) applied += 1
  }
  return { applied }
})
