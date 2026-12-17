import { audit, requireAuthed } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'

// Canonical path (real-backend contract): DELETE /auth/tokens/:id —
// revoke one of the caller's own tokens.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const idx = d.tokens.findIndex(t => t.info.id === id && t.userId === user.id)
  if (idx === -1) fail('NOT_FOUND', 'Token not found')
  const [removed] = d.tokens.splice(idx, 1)
  audit(user.email, 'token.revoke', removed?.info.label ?? id ?? '')
  return { ok: true }
})
