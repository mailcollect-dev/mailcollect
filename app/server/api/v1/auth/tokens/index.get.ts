import type { ApiTokenInfo } from '#shared/types'
import { requireAuthed } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

// Self-service API tokens (ARCHITECTURE §3 / PROJECT_NOTES "API Tokens").
// Canonical path (real-backend contract): GET /auth/tokens — lists the
// caller's own tokens (metadata only — plaintext never returned).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  return { items: db().tokens.filter(t => t.userId === user.id).map(t => t.info) }
})
