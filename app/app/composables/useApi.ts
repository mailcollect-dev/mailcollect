// Typed API client: surfaces the shared error envelope ({ error: { code, message, details? } }).
export class ApiError extends Error {
  code: string
  status: number
  details?: unknown

  constructor(code: string, message: string, status = 0, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
  }
}

export interface ApiInit {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, unknown>
  /** perf: allow callers (e.g. superseded search loads) to abort the request */
  signal?: AbortSignal
  /** byte-ish endpoints (raw .eml is served application/octet-stream by the
   *  backend and the proxy forwards that verbatim): force text decoding so
   *  ofetch never hands back a Blob (rendered as "[object Blob]") */
  responseType?: 'text' | 'json' | 'blob' | 'arrayBuffer'
  /** internal: set after one silent-refresh retry so a 401 can never loop */
  _retried?: boolean
}

// ---------------------------------------------------------------------------
// integ-fix2 M1: client-side silent token refresh.
// An expired mc_at makes apiFetch throw 401 AUTH_INVALID; we then POST
// /auth/refresh exactly once (httpOnly mc_rt authenticates it; the backend
// accepts the rotation even with the dead mc_at attached), replay the
// original request, and only on hard failure send the user to
// /login?next=<path>. Anonymous 401s (AUTH_REQUIRED with no known session)
// are left alone: public pages render their anonymous state instead.
// ---------------------------------------------------------------------------
const NO_REFRESH_ENDPOINTS = /\/api\/v1\/auth\/(login|refresh|logout|setup-status|create-admin)(\?|$)/

let refreshInflight: Promise<boolean> | null = null

export function refreshSessionOnce(): Promise<boolean> {
  if (!refreshInflight) {
    refreshInflight = (async () => {
      try {
        // nits N1: this now also runs during SSR (deep link with an expired
        // mc_at): useRequestFetch forwards the incoming cookie to the nitro
        // handler AND relays the backend's Set-Cookie onto the document
        // response, so the browser receives the rotated mc_at/mc_rt pair and
        // the middleware can re-check the session WITHOUT a /login bounce.
        let post = $fetch
        if (import.meta.server) {
          try { post = useRequestFetch() } catch { return false }
        }
        const res = await post<SessionUserPatch>('/api/v1/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        })
        // Keep session state in sync so guards/isAdmin see the refreshed user.
        try {
          const su = useState<RefreshedUser | null>('session-user', () => null)
          if (res?.user) su.value = res.user
          useState<boolean>('prefs-loaded', () => false).value = false
        } catch { /* outside a Nuxt context: cookies updated, state re-loads next nav */ }
        return true
      } catch {
        return false
      }
    })()
    void refreshInflight.finally(() => { refreshInflight = null })
  }
  return refreshInflight
}

interface SessionUserPatch {
  accessToken?: string
  user?: { id: string; email: string; name: string | null; role: 'admin' | 'user' }
}
type RefreshedUser = NonNullable<SessionUserPatch['user']>

export async function apiFetch<T>(url: string, init: ApiInit = {}): Promise<T> {
  // During SSR use the request-scoped fetcher so the incoming cookie is forwarded
  // to the internal /api/v1 handler; on the client this is plain $fetch.
  // Guard: a navigation aborted mid-SSR can resume an awaited continuation after
  // the Nuxt context is already closed — useRequestFetch() then throws
  // [NUXT_E1001] and the (already-discarded) result spams the server log.
  // Fall back to plain $fetch; its failure surfaces as a normal ApiError.
  let fetcher: typeof $fetch
  if (import.meta.server) {
    try { fetcher = useRequestFetch() } catch { fetcher = $fetch as typeof $fetch }
  } else {
    fetcher = $fetch
  }
  let namespaceHeaders: Record<string, string> | undefined
  try {
    const activeNs = useState<string>('mc-namespace', () => 'default').value
    if (activeNs && activeNs !== 'default') namespaceHeaders = { 'x-mailcollect-namespace': activeNs }
  } catch { /* outside a Nuxt context */ }
  try {
    return await fetcher<T>(url, {
      method: init.method ?? 'GET',
      ...(namespaceHeaders ? { headers: namespaceHeaders } : {}),
      ...(init.responseType ? { responseType: init.responseType } : {}),
      ...(init.body !== undefined ? { body: init.body } : {}),
      ...(init.query ? { query: init.query } : {}),
      ...(init.signal ? { signal: init.signal } : {}),
      credentials: 'include',
    })
  } catch (e) {
    const err = e as { statusCode?: number, statusMessage?: string, data?: unknown }
    // Nuxt serializes server errors through `data`; our envelope sits under `data.error`
    // (direct) or `data.data.error` (thrown via createError).
    const raw = (err && typeof err.data === 'object' && err.data !== null) ? err.data as Record<string, unknown> : undefined
    const nested = raw && typeof raw.data === 'object' && raw.data !== null ? (raw.data as Record<string, unknown>) : undefined
    const envelope = (raw?.error ?? nested?.error) as
      | { code?: string, message?: string, details?: unknown }
      | undefined
    const status = err.statusCode ?? 0
    if (envelope?.code) {
      const apiErr = new ApiError(envelope.code, envelope.message ?? envelope.code, status, envelope.details)
      // --- silent refresh on an expired access token (client only; SSR has no
      // interactive session to rescue and must not spawn cookie round-trips).
      const isAuthEndpoint = NO_REFRESH_ENDPOINTS.test(url)
      let knownSession = false
      if (import.meta.client && status === 401 && !isAuthEndpoint && !init._retried) {
        try { knownSession = useState<unknown>('session-user', () => null).value != null } catch { /* no context */ }
        const sessionish =
          envelope.code === 'AUTH_INVALID' || envelope.code === 'AUTH_TOKEN_EXPIRED' ||
          (envelope.code === 'AUTH_REQUIRED' && knownSession)
        if (sessionish) {
          if (await refreshSessionOnce()) {
            return apiFetch<T>(url, { ...init, _retried: true })
          }
          if (knownSession) {
            const path = (globalThis.location?.pathname ?? '') + (globalThis.location?.search ?? '')
            if (!path.startsWith('/login')) {
              void navigateTo(`/login?next=${encodeURIComponent(path)}`, { replace: true })
            }
          }
        }
      }
      throw apiErr
    }
    throw new ApiError('INTERNAL', (e as Error)?.message ?? 'Network error', status)
  }
}

export function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : (e as Error)?.message ?? 'Unexpected error'
}

/**
 * Unwrap a list response: the real backend wraps collections as { items: [...] }
 * (ARCHITECTURE §3); the CLI tolerates both, so we do too. Bare arrays still work
 * against older/mis-shaped servers; anything else yields an empty list.
 */
export function asItems<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[]
  const items = (res as { items?: unknown } | null | undefined)?.items
  return Array.isArray(items) ? (items as T[]) : []
}
