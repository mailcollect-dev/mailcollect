import { requireAdmin } from '../../../../utils/auth'
import { db } from '../../../../utils/store'

// integ-fix2 H1: serve the canonical AdminSettingsView (backend shape) —
// { anonymousVisibility, onboardingDone, retention{ttlSeconds,maxCount,maxSizeBytes}|null }.
// The old flat mock shape (retentionDays/anonymousEnabled/...) is no longer on
// the wire; the mock store's flat fields stay an internal detail.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  requireAdmin(event)
  const s = db().settings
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
