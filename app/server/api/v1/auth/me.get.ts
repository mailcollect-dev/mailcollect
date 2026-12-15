import type { MeResponse } from '#shared/types'
import { currentUser, isAnonymous } from '../../../utils/auth'
import { sessionUser } from '../../../utils/mappers'

export default defineEventHandler((event): MeResponse => {
  const user = currentUser(event)
  return { user: isAnonymous(user) ? null : sessionUser(user) }
})
