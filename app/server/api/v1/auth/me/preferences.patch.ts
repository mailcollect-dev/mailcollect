import { z } from 'zod'
import type { Prefs } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { currentUser } from '../../../../utils/auth'
import { parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'

const PrefsPatch = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  shortcutsEnabled: z.boolean().optional(),
  threadingEnabled: z.boolean().optional(),
  splitView: z.boolean().optional(),
  lastMessageTab: z.enum(['html', 'text', 'raw']).optional(),
  adminWarningSeen: z.boolean().optional(),
})

// Canonical path (real-backend contract): PATCH /auth/me/preferences.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const patch = await parseBody(event, PrefsPatch)
  const d = db()
  const current = { ...DEFAULT_PREFS, ...(d.prefs[user.id] ?? {}) }
  const next = { ...current, ...patch }
  d.prefs[user.id] = next
  return next
})
