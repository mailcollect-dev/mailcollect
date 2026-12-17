// Dev-only: wipe the mock instance back to a "fresh install" (no admin) so the
// /setup wizard and the seeded-allow-all first-login flow can be exercised.
import { requireAdmin, audit } from '../../../../utils/auth'
import { reseed, db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  audit(admin.email, 'dev.reset-fresh', 'mock instance wiped to first-run state')
  reseed()
  const d = db()
  d.users = d.users.filter(u => u.id === 'anonymous')
  for (const id of Object.keys(d.states)) if (id !== 'anonymous') delete d.states[id]
  for (const id of Object.keys(d.prefs)) if (id !== 'anonymous') delete d.prefs[id]
  d.filters = []
  d.tokens = []
  d.sessions = {}
  d.audit.unshift({
    id: 'aud_fresh', at: new Date().toISOString(),
    actorEmail: admin.email, action: 'dev.reset-fresh', target: 'no-admin instance',
  })
  return { ok: true }
})
