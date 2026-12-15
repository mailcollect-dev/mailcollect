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
    const res = await apiFetch<MeResponse>('/api/v1/auth/me')
    user.value = res.user
    loaded.value = true
  }

  async function login(email: string, password: string) {
    const res = await apiFetch<SessionResponse>('/api/v1/auth/login', {
      method: 'POST', body: { email, password },
    })
    user.value = res.user
    loaded.value = true
    return res.user
  }

  async function logout() {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' })
    user.value = null
    loaded.value = true
  }

  /** rotate the revocable session (POST /auth/refresh) */
  async function refresh() {
    const res = await apiFetch<SessionResponse>('/api/v1/auth/refresh', { method: 'POST' })
    user.value = res.user
    loaded.value = true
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
