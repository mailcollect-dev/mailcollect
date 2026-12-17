import type { SessionResponse } from '@mailcollect/shared'
import type { MeResponse } from '#shared/types'
import { apiFetch } from './useApi'

export interface SessionUser {
  id: string
  email: string
  name: string | null
  role: 'admin' | 'user'
}

export function useSession() {
  const user = useState<SessionUser | null>('session-user', () => null)
  const loaded = useState<boolean>('session-loaded', () => false)

  async function load(force = false) {
    if (loaded.value && !force) return
    // mock wire: { user: <user|null> }; real backend wire: the user object
    // directly (with anonymous: true for the shared anonymous identity, which
    // we map to null = "not signed in", same semantics as the mock).
    const res = await apiFetch<MeResponse | (SessionUser & { anonymous?: boolean })>('/api/v1/auth/me')
    const u = (res && typeof res === 'object' && 'user' in res)
      ? (res as MeResponse).user
      : (res as SessionUser & { anonymous?: boolean })
    user.value = u && !(u as { anonymous?: boolean }).anonymous ? u : null
    loaded.value = true
  }

  // Prefs (theme, threading, tab) are per-user, but the prefs cache lives in
  // shared useState('prefs-loaded'). On /login SSR the prefs fetch runs
  // anonymously (401 -> DEFAULT_PREFS, loaded=true serialized into the payload);
  // after an SPA login nothing refetched, so the client kept DEFAULT (theme
  // 'system') even though the user's stored theme was e.g. 'dark'. Invalidate
  // on every identity change so the middleware's loadPrefs() refetches for the
  // new identity (parity item 4: /auth/me/preferences must apply post-login).
  function invalidatePrefs() {
    useState<boolean>('prefs-loaded', () => false).value = false
  }

  async function login(email: string, password: string) {
    const res = await apiFetch<SessionResponse>('/api/v1/auth/login', {
      method: 'POST', body: { email, password },
    })
    user.value = res.user
    loaded.value = true
    invalidatePrefs()
    return res.user
  }

  async function logout() {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' })
    user.value = null
    loaded.value = true
    invalidatePrefs()
  }

  /** rotate the revocable session (POST /auth/refresh) */
  async function refresh() {
    const res = await apiFetch<SessionResponse>('/api/v1/auth/refresh', { method: 'POST' })
    user.value = res.user
    loaded.value = true
    invalidatePrefs()
    return res.user
  }

  return {
    user,
    loaded,
    isAdmin: computed(() => user.value?.role === 'admin'),
    isAuthed: computed(() => user.value !== null),
    load,
    login,
    logout,
    refresh,
  }
}
