import type { SetupStatusView } from '@mailcollect/shared'
import { backendBaseUrl } from '../../../utils/backendProxy'

// Canonical path (real-backend contract): GET /auth/setup-status.
// integ-fix2 L2: the response carries `proxyMode` — true when this nitro layer
// forwards to a real backend (MC_BACKEND_URL set). It is app-server metadata,
// so in proxy mode we fetch the upstream status and merge the flag in (client
// hides mock-only affordances: login quick-fill, simulate, dev-reset).
export default defineEventHandler(async (event) => {
  const base = backendBaseUrl()
  if (base) {
    try {
      const res = await fetch(`${base}/api/v1/auth/setup-status`)
      const upstream = await res.json().catch(() => ({})) as Record<string, unknown>
      const out: SetupStatusView = {
        needsSetup: upstream.needsSetup === true,
        ...(typeof upstream.seedAnonymousAllowEnabled === 'boolean'
          ? { seedAnonymousAllowEnabled: upstream.seedAnonymousAllowEnabled }
          : {}),
        proxyMode: true,
      }
      return out
    } catch (err) {
      setResponseStatus(event, 502, 'UPSTREAM_UNAVAILABLE')
      setHeader(event, 'content-type', 'application/json')
      const message = `Backend at ${base} unreachable: ${(err as Error)?.message ?? 'unknown error'}`
      return send(event, JSON.stringify({ error: { code: 'UPSTREAM_UNAVAILABLE', message } }, null, 2))
    }
  }
  return { needsSetup: !db().users.some(u => u.role === 'admin'), proxyMode: false }
})
