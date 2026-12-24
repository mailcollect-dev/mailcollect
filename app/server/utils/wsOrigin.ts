// Origin check for browser WebSocket upgrades (VH-01, white-hat round 3).
// The backend enforces the same rule (close 4403), but the app's WS bridge
// opens the upstream socket server-side with a token query param — so the
// browser-facing upgrade must enforce Origin itself or the backend check is
// bypassed. Non-browser clients (no Origin header) are allowed, matching the
// backend behaviour.

function headerValue(headers: unknown, name: string): string | null {
  if (!headers) return null
  const withGet = headers as { get?: (n: string) => string | null }
  if (typeof withGet.get === 'function') {
    const value = withGet.get(name)
    return typeof value === 'string' ? value : null
  }
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === name) {
      if (typeof v === 'string') return v
      if (Array.isArray(v) && typeof v[0] === 'string') return v[0]
    }
  }
  return null
}

export function normalizeHost(host: string): string {
  try {
    return new URL(`http://${host}`).host.replace(/:80$/, '').replace(/:443$/, '')
  } catch {
    return host
  }
}

/** True when the upgrade carries an Origin whose host differs from the request Host. */
export function isCrossOriginRequest(request: unknown): boolean {
  const headers = (request as { headers?: unknown } | undefined)?.headers
  const origin = headerValue(headers, 'origin')
  if (!origin) return false
  const host = headerValue(headers, 'host') ?? ''
  let originHost: string | null = null
  try {
    originHost = normalizeHost(new URL(origin).host)
  } catch {
    originHost = null
  }
  return originHost !== normalizeHost(host)
}
