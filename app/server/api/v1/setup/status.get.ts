import type { SetupStatus } from '#shared/types'
import { db } from '../../../utils/store'

export default defineEventHandler((): SetupStatus => {
  return { needsSetup: !db().users.some(u => u.role === 'admin') }
})
