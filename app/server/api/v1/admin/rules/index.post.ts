import { z } from 'zod'
import {
  VisibilityRuleCreateRequest, RuleTarget, type VisibilityRule,
} from '@mailcollect/shared'
import { audit, requireAdmin } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'
import { emitLive } from '../../../../utils/live'

function validateTargets(d: ReturnType<typeof db>, targets: z.infer<typeof RuleTarget>[]): void {
  for (const t of targets) {
    if (t.kind === 'user' && !d.users.some(u => u.id === t.userId && u.id !== 'anonymous')) {
      fail('VALIDATION', `Unknown target user: ${t.userId}`)
    }
    if (t.kind === 'group' && !d.groups.some(g => g.id === t.groupId)) {
      fail('VALIDATION', `Unknown target group: ${t.groupId}`)
    }
  }
}

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  // nits N3: shared STRICT contract — an unknown key (e.g. `name`) 422s here
  // exactly like the real backend, instead of being silently dropped.
  const body = await parseBody(event, VisibilityRuleCreateRequest)
  const d = db()
  validateTargets(d, body.targets)
  const rule: VisibilityRule = {
    id: nextId('rule'),
    kind: body.kind,
    targets: body.targets,
    match: body.match,
    enabled: body.enabled, // shared schema defaults to true
  }
  d.rules.push(rule)
  audit(admin.email, 'rule.create', `${rule.kind} rule ${rule.id}`)
  emitLive({ type: 'rule_changed' })
  return rule
})
