// Catch-all passthrough for /api/v1/* (integ-fix2 M4).
//
// Nitro prefers the most specific static route, so this handler runs ONLY when
// no dedicated mock handler file matched — e.g. POST /admin/retention/run,
// POST /messages/:id/release, POST /admin/onboarding/anonymous-visibility and
// every future backend route: zero mock files needed for a backend route to be
// reachable through the app.
//
// - proxy mode (MC_BACKEND_URL set): forward verbatim (backend envelope,
//   cookies, status codes all included).
// - mock mode: shared ErrorEnvelope 404 NOT_FOUND (never the nitro HTML page),
//   naming the missing method+path so integration gaps stay debuggable.
import { proxyToBackend } from '../../utils/backendProxy'
import { fail } from '../../utils/http'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  fail('NOT_FOUND', `No mock handler and no proxy target for ${event.method} ${event.path}`)
})
