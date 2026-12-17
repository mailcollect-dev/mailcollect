// Quick state probe through the proxy.
import { APP, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
const r = await fetch(`${APP}/api/v1/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }),
})
const cookies = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
const j = async (p) => { const res = await fetch(APP + p, { headers: { cookie: cookies } }); return res.json() }
const users = await j('/api/v1/admin/users')
const groups = await j('/api/v1/admin/groups')
const rules = await j('/api/v1/admin/rules')
const hooks = await j('/api/v1/admin/webhooks')
const tokens = await j('/api/v1/auth/tokens')
const folders = await j('/api/v1/folders')
console.log(JSON.stringify({
  users: users.items.map(u => u.email + ':' + u.role + ':' + u.enabled),
  groups: groups.items.map(g => g.name + ':' + g.memberIds.length),
  rules: rules.items.map(r2 => `${r2.id} ${r2.kind} ${JSON.stringify(r2.targets)} ${JSON.stringify(r2.match.conditions?.[0] ?? {})}`),
  hooks: hooks.items.map(h => h.url + ' secret=' + h.hasSecret),
  tokens: tokens.items.map(t => t.label + ':' + t.id),
  folders: folders.items.map(f => f.name),
}, null, 1))
