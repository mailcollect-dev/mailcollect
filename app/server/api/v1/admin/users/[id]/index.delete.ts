import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  if (!id) fail('NOT_FOUND', 'User not found')
  const d = db()
  const user = d.users.find(u => u.id === id && u.id !== 'anonymous')
  if (!user) fail('NOT_FOUND', 'User not found')
  if (user.role === 'admin' && d.users.filter(u => u.role === 'admin').length <= 1) {
    fail('CONFLICT', 'Instance must keep at least one admin')
  }
  if (user.id === admin.id) fail('CONFLICT', 'You cannot delete your own account')
  d.users = d.users.filter(u => u.id !== id)
  delete d.states[id]
  delete d.prefs[id]
  d.filters = d.filters.filter(f => f.userId !== id)
  d.groups.forEach(g => { g.memberIds = g.memberIds.filter(m => m !== id) })
  audit(admin.email, 'user.delete', user.email)
  return { ok: true }
})
