import type { SetupStatus } from '#shared/types'
import { db } from '../../../utils/store'

// Canonical path (real-backend contract): GET /auth/setup-status.
export default defineEventHandler((): SetupStatus => {
  return { needsSetup: !db().users.some(u => u.role === 'admin') }
})
