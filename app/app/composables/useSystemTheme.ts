// Live OS color-scheme preference ('light' | 'dark').
//
// @nuxtjs/color-mode only exposes the system scheme through colorMode.value
// while the stored preference is 'system'; when the user picked an explicit
// light/dark mode, colorMode.value no longer tracks the OS. The theme controls
// need the system state in both cases: to describe auto ("follows system
// (dark)") and to flag an explicit choice that happens to match the system
// ("Dark · matches system").
export function useSystemTheme() {
  // SSR/hydration start at 'light'; onMounted syncs the real OS value so the
  // server and first client render always agree.
  const systemTheme = ref<'light' | 'dark'>('light')
  let mql: MediaQueryList | null = null
  function sync() {
    systemTheme.value = mql?.matches ? 'dark' : 'light'
  }
  onMounted(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    mql = window.matchMedia('(prefers-color-scheme: dark)')
    sync()
    mql.addEventListener('change', sync)
  })
  onBeforeUnmount(() => {
    mql?.removeEventListener('change', sync)
    mql = null
  })
  return { systemTheme }
}
