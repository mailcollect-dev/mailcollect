import { z } from 'zod'
import type { AdminSettings } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { emitLive } from '../../../../utils/live'

const SettingsPatch = z.object({
  retentionDays: z.number().int().min(0).nullable().optional(),
  maxMessageCount: z.number().int().min(0).nullable().optional(),
  maxStoreSizeMb: z.number().int().min(0).nullable().optional(),
  anonymousEnabled: z.boolean().optional(),
  seededAllowAllActive: z.boolean().optional(),
  linkCheckEnabled: z.boolean().optional(),
})

export default defineEventHandler(async (event): Promise<AdminSettings> => {
  const admin = requireAdmin(event)
  const patch = await parseBody(event, SettingsPatch)
  const d = db()
  const s = d.settings
  if (patch.retentionDays !== undefined) s.retentionDays = patch.retentionDays
  if (patch.maxMessageCount !== undefined) s.maxMessageCount = patch.maxMessageCount
  if (patch.maxStoreSizeMb !== undefined) s.maxStoreSizeMb = patch.maxStoreSizeMb
  if (patch.anonymousEnabled !== undefined) s.anonymousEnabled = patch.anonymousEnabled
  if (patch.linkCheckEnabled !== undefined) s.linkCheckEnabled = patch.linkCheckEnabled
  if (patch.seededAllowAllActive !== undefined) {
    s.seededAllowAllActive = patch.seededAllowAllActive
    const seed = d.rules.find(r => r.id === 'rule_seed_allow_all')
    if (seed) seed.enabled = patch.seededAllowAllActive
    emitLive({ type: 'rule_changed' })
  }
  audit(admin.email, 'settings.update', Object.keys(patch).join(','))
  return s
})
