import type { MessageSummary } from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { fail } from '../../../utils/http'
import { audit } from '../../../utils/auth'
import { simulateIngest } from '../../../utils/ingest'
import { toSummary } from '../../../utils/mappers'

// Dev-only: exercise the ingest -> filter -> webhook -> live-push path from the UI.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  if (user.id === 'anonymous') fail('AUTH_REQUIRED', 'Sign in to simulate ingest')
  const msg = simulateIngest('button')
  audit(user.email, 'dev.simulate-ingest', msg.subject)
  return toSummary(msg, user.id)
})
