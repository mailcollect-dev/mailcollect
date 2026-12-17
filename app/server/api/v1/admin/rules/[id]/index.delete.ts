import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'
import { emitLive } from '../../../../../utils/live'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const rule = d.rules.find(r => r.id === id)
  if (!rule) fail('NOT_FOUND', 'Rule not found')
  d.rules = d.rules.filter(r => r.id !== id)
  if (id === 'rule_seed_allow_all') d.settings.seededAllowAllActive = false
  audit(admin.email, 'rule.delete', rule.id)
  emitLive({ type: 'rule_changed' })
  return { ok: true }
})
