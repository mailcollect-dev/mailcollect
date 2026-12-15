import type { Prefs } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { currentUser } from '../../../utils/auth'
import { db } from '../../../utils/store'

export default defineEventHandler((event): Prefs => {
  const user = currentUser(event)
  return { ...DEFAULT_PREFS, ...(db().prefs[user.id] ?? {}) }
})

