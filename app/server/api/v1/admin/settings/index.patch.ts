import { z } from 'zod'
import { AdminSettingsPatch } from '@mailcollect/shared'
import { audit, requireAdmin } from '../../../../utils/auth'
import { parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'
import { emitLive } from '../../../../utils/live'

// integ-fix2 H1: the mock speaks the SAME contract as the real backend —
// body is the strict shared AdminSettingsPatch ({anonymousVisibility,
// retention{ttlSeconds,maxCount,maxSizeBytes}}). The old flat mock-only
// fields (retentionDays, anonymousEnabled, seededAllowAllActive, ...) are
// GONE: they were the silent-no-op channel against the real backend, and the
// backend now 422s them. Mock store keeps its flat internal representation;
// this handler maps contract <-> store.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const admin = requireAdmin(event)
  // parseBody enforces the strict schema -> unknown/flat keys 422 VALIDATION,
  // identical to the backend behavior (mock + client + backend all agree).
  const patch = await parseBody(event, AdminSettingsPatch)
  const d = db()
  const s = d.settings
  const setSeed = (active: boolean) => {
    s.seededAllowAllActive = active
    const seed = d.rules.find(r => r.id === 'rule_seed_allow_all')
    if (seed) seed.enabled = active
    emitLive({ type: 'rule_changed' })
  }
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
  if (patch.linkCheckEnabled !== undefined) s.linkCheckEnabled = patch.linkCheckEnabled
  audit(admin.email, 'settings.update', Object.keys(patch).join(','))
  // Response mirrors the backend's AdminSettingsView exactly (see index.get.ts).
  return {
    anonymousVisibility: s.seededAllowAllActive ? ('allow_all' as const) : ('restricted' as const),
    onboardingDone: true,
    linkCheckEnabled: s.linkCheckEnabled !== false,
    retention: s.retentionDays === null && s.maxMessageCount === null && s.maxStoreSizeMb === null
      ? null
      : {
          ttlSeconds: s.retentionDays === null ? null : s.retentionDays * 86_400,
          maxCount: s.maxMessageCount,
          maxSizeBytes: s.maxStoreSizeMb === null ? null : s.maxStoreSizeMb * 1_048_576,
        },
  }
})
