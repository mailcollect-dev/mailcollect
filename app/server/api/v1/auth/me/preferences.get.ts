import { currentUser } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

// Canonical path (real-backend contract): GET /auth/me/preferences.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  // backend parity: { preferences: storedOrNull } (client applies defaults)
  return { preferences: db().prefs[user.id] ?? null }
})
