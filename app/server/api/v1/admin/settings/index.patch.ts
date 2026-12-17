import { z } from 'zod'
import { AdminSettingsPatch } from '@mailcollect/shared'
import type { AdminSettings } from '#shared/types'
import { audit, requireAdmin } from '../../../../utils/auth'
import { parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { emitLive } from '../../../../utils/live'

// Accepts the shared AdminSettingsPatch contract (anonymousVisibility,
// retention{ttlSeconds,maxCount,maxSizeBytes}) plus the mock-local flat fields
// the current UI also exercises. Shared schema is validated first.
const SettingsPatch = z.intersection(
  AdminSettingsPatch,
  z.object({
    retentionDays: z.number().int().min(0).nullable().optional(),
    maxMessageCount: z.number().int().min(0).nullable().optional(),
    maxStoreSizeMb: z.number().int().min(0).nullable().optional(),
    anonymousEnabled: z.boolean().optional(),
    seededAllowAllActive: z.boolean().optional(),
    linkCheckEnabled: z.boolean().optional(),
  }),
)

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  const patch = await parseBody(event, SettingsPatch)
  const d = db()
  const s = d.settings
  const setSeed = (active: boolean) => {
    s.seededAllowAllActive = active
    const seed = d.rules.find(r => r.id === 'rule_seed_allow_all')
    if (seed) seed.enabled = active
    emitLive({ type: 'rule_changed' })
  }
  // shared contract shape
  if (patch.anonymousVisibility !== undefined) {
    const active = patch.anonymousVisibility === 'allow_all'
    if (active) s.anonymousEnabled = true
    setSeed(active)
  }
  if (patch.retention !== undefined) {
    const r = patch.retention
    if (r.ttlSeconds !== undefined) s.retentionDays = r.ttlSeconds === null ? null : Math.round(r.ttlSeconds / 86_400)
    if (r.maxCount !== undefined) s.maxMessageCount = r.maxCount
    if (r.maxSizeBytes !== undefined) s.maxStoreSizeMb = r.maxSizeBytes === null ? null : Math.round(r.maxSizeBytes / 1_048_576)
  }
  // mock-local flat fields
  if (patch.retentionDays !== undefined) s.retentionDays = patch.retentionDays
  if (patch.maxMessageCount !== undefined) s.maxMessageCount = patch.maxMessageCount
  if (patch.maxStoreSizeMb !== undefined) s.maxStoreSizeMb = patch.maxStoreSizeMb
  if (patch.anonymousEnabled !== undefined) s.anonymousEnabled = patch.anonymousEnabled
  if (patch.linkCheckEnabled !== undefined) s.linkCheckEnabled = patch.linkCheckEnabled
  if (patch.seededAllowAllActive !== undefined) setSeed(patch.seededAllowAllActive)
  audit(admin.email, 'settings.update', Object.keys(patch).join(','))
  return { ...s, anonymousVisibility: s.seededAllowAllActive ? 'allow_all' : 'restricted' }
})
