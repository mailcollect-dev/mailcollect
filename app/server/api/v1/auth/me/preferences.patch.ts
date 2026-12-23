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
  lastMessageTab: z.enum(['html', 'text', 'headers', 'raw', 'analysis']).optional(),
  adminWarningSeen: z.boolean().optional(),
})

// Canonical path (real-backend contract): PATCH /auth/me/preferences.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const patch = await parseBody(event, PrefsPatch)
  const d = db()
  // backend parity: merge into the stored record only (no defaults baked in),
  // respond { preferences: next }
  const next = { ...(d.prefs[user.id] ?? {}), ...patch } as Prefs
  d.prefs[user.id] = next
  return { preferences: next }
})
