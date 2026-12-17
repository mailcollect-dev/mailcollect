import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'
import { emitLive } from '../../../../../utils/live'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const group = d.groups.find(g => g.id === id)
  if (!group) fail('NOT_FOUND', 'Group not found')
  d.groups = d.groups.filter(g => g.id !== id)
  // rules targeting the group lose it
  for (const rule of d.rules) {
    rule.targets = rule.targets.filter(t => !(t.kind === 'group' && t.groupId === id))
  }
  d.rules = d.rules.filter(r => r.targets.length > 0)
  audit(admin.email, 'group.delete', group.name)
  emitLive({ type: 'rule_changed' })
  return { ok: true }
})
