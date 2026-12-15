import type { MessageTab, Prefs, ThemePref } from '#shared/types'
import { DEFAULT_PREFS } from '#shared/types'
import { apiFetch } from './useApi'

export function usePrefs() {
  const prefs = useState<Prefs>('prefs', () => ({ ...DEFAULT_PREFS }))
  const loaded = useState<boolean>('prefs-loaded', () => false)

  async function load(force = false) {
    if (loaded.value && !force) return
    prefs.value = await apiFetch<Prefs>('/api/v1/me/prefs')
    loaded.value = true
    applyTheme(prefs.value.theme)
  }

  function applyTheme(theme: ThemePref) {
    const colorMode = useColorMode()
    colorMode.preference = theme
  }

  async function patch(patch: Partial<Prefs>) {
    prefs.value = { ...prefs.value, ...patch }
    if (patch.theme) applyTheme(patch.theme)
    try {
      prefs.value = await apiFetch<Prefs>('/api/v1/me/prefs', { method: 'PATCH', body: patch })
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
