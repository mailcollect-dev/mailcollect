import { z } from 'zod'
import {
  ConditionGroup as ConditionGroupSchema, RuleTarget, type VisibilityRule,
} from '@mailcollect/shared'
import { audit, requireAdmin } from '../../../../../utils/auth'
import { fail, parseBody } from '../../../../../utils/http'
import { db } from '../../../../../utils/store'
import { emitLive } from '../../../../../utils/live'

const RulePatch = z.object({
  kind: z.enum(['allow', 'deny']).optional(),
  targets: z.array(RuleTarget).min(1).optional(),
  match: ConditionGroupSchema.optional(),
  enabled: z.boolean().optional(),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const rule = d.rules.find(r => r.id === id)
  if (!rule) fail('NOT_FOUND', 'Rule not found')
  const body = await parseBody(event, RulePatch)
  if (body.targets) {
    for (const t of body.targets) {
      if (t.kind === 'user' && !d.users.some(u => u.id === t.userId && u.id !== 'anonymous')) {
        fail('VALIDATION', `Unknown target user: ${t.userId}`)
      }
      if (t.kind === 'group' && !d.groups.some(g => g.id === t.groupId)) {
        fail('VALIDATION', `Unknown target group: ${t.groupId}`)
      }
    }
  }
  if (body.kind) rule.kind = body.kind
  if (body.targets) rule.targets = body.targets
  if (body.match) rule.match = body.match
  if (body.enabled !== undefined) rule.enabled = body.enabled
  if (rule.id === 'rule_seed_allow_all') d.settings.seededAllowAllActive = rule.enabled
  audit(admin.email, 'rule.update', `${rule.kind} rule ${rule.id}`)
  emitLive({ type: 'rule_changed' })
  return rule
})
