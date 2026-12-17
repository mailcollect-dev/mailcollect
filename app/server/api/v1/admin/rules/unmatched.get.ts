import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'
import { matchGroup } from '../../../../utils/visibility'

// Admin flag: messages matching NO enabled rule (admins-only by default).
// Shown only when non-admin users exist (PROJECT_NOTES resolution).
// integ-fix2 H2: same {count, shown} contract as the real backend's
// GET /admin/rules/unmatched (which now exists there too).
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const d = db()
  const shown = d.users.some(u => u.role !== 'admin' && u.id !== 'anonymous')
  const enabled = d.rules.filter(r => r.enabled)
  const count = d.messages.filter(m => !enabled.some(r => matchGroup(m, r.match))).length
  return { count, shown }
})
