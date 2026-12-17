import type { LiveEvent } from '#shared/types'
import { eventsSince } from '../../../utils/live'

// Polling fallback for the WS hub: GET /api/v1/live/events?since=<seq>
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const q = getQuery(event)
  const since = typeof q.since === 'string' ? Number(q.since) || 0 : 0
  return eventsSince(since)
})
