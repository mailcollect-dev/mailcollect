import type { Prefs } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { currentUser } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

// Canonical path (real-backend contract): GET /auth/me/preferences.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  return { ...DEFAULT_PREFS, ...(db().prefs[user.id] ?? {}) }
})
