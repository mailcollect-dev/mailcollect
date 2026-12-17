import type { MessageTab, Prefs, ThemePref } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { apiFetch } from './useApi'

export function usePrefs() {
  const prefs = useState<Prefs>('prefs', () => ({ ...DEFAULT_PREFS }))
  const loaded = useState<boolean>('prefs-loaded', () => false)
  // capture the color-mode handle synchronously while the Nuxt context is
  // valid; calling useColorMode() from a detached async continuation throws
  // "composable called outside of a Nuxt instance".
  const colorMode = useColorMode()

  async function load(force = false) {
    if (!loaded.value || force) {
      prefs.value = await fetchPrefs()
      loaded.value = true
    }
    // SSR serialized `prefs` into the payload (so `loaded` is true on the
    // client), but applyTheme is client-only — always call it here so a stored
    // theme lands after hydration/reload (no-op on the server).
    if (import.meta.client) {
      applyTheme(prefs.value.theme)
      // @nuxtjs/color-mode re-syncs `preference` from localStorage during app
      // mount; a middleware-time write (hard reload, before mount) gets
      // clobbered. Re-apply once after mount — hookOnce never re-fires once
      // mounted, so the immediate call above covers later navigations.
      useNuxtApp().hooks.hookOnce('app:mounted', () => applyTheme(prefs.value.theme))
    }
  }

  // Backend wire: { preferences: <record|null> } (parity item 4); null/absent
  // => client defaults. Bare Prefs objects are tolerated (older mocks).
  async function fetchPrefs(): Promise<Prefs> {
    const res = await apiFetch<{ preferences?: Prefs | null } | Prefs>('/api/v1/auth/me/preferences')
    const stored = (res && typeof res === 'object' && 'preferences' in res) ? res.preferences : res
    return { ...DEFAULT_PREFS, ...(stored ?? {}) }
  }

  function applyTheme(theme: ThemePref) {
    // writing preference only makes sense on the client; SSR render stays
    // neutral so the @nuxtjs/color-mode inline script cannot hydration-mismatch
    if (import.meta.server) return
    colorMode.preference = theme
  }

  async function patch(patch: Partial<Prefs>) {
    prefs.value = { ...prefs.value, ...patch }
    if (patch.theme) applyTheme(patch.theme)
    try {
      const res = await apiFetch<{ preferences?: Prefs | null } | Prefs>(
        '/api/v1/auth/me/preferences', { method: 'PATCH', body: patch })
      const stored = (res && typeof res === 'object' && 'preferences' in res) ? res.preferences : res
      prefs.value = { ...DEFAULT_PREFS, ...(stored ?? prefs.value) }
      if (patch.theme) applyTheme(patch.theme)
    } catch {
      // local value already optimistic; mock will persist on next successful patch
    }
  }

  function setTab(tab: MessageTab) {
    if (prefs.value.lastMessageTab !== tab) void patch({ lastMessageTab: tab })
  }

  return { prefs, loaded, load, patch, setTab }
}
