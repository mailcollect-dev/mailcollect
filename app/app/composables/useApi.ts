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
}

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
  try {
    return await fetcher<T>(url, {
      method: init.method ?? 'GET',
      ...(init.body !== undefined ? { body: init.body } : {}),
      ...(init.query ? { query: init.query } : {}),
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
    if (envelope?.code) {
      throw new ApiError(envelope.code, envelope.message ?? envelope.code, err.statusCode ?? 0, envelope.details)
    }
    throw new ApiError('INTERNAL', (e as Error)?.message ?? 'Network error', err?.statusCode ?? 0)
  }
}

export function errMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : (e as Error)?.message ?? 'Unexpected error'
}
