// Global guard: admin route gating + setup-wizard reachability.
// Zero-config rule (PROJECT_NOTES): a no-admin instance must NOT bounce
// visitors to /setup — anonymous visitors see the inbox immediately.
// /setup is only served when visited explicitly.
export default defineNuxtRouteMiddleware(async (to) => {
  const { user, load } = useSession()
  const { load: loadPrefs } = usePrefs()

  let status: { needsSetup: boolean; proxyMode?: boolean }
  try {
    status = await $fetch('/api/v1/auth/setup-status')
  } catch {
    return // backend down — render what we can; pages surface their own errors
  }
  // integ-fix2 L2: expose whether the nitro layer forwards to the real backend
  // (MC_BACKEND_URL). Pages hide mock-only affordances (login quick-fill,
  // simulate-ingest, dev-reset) when this is set — those endpoints 404 there.
  try { useState<boolean>('proxy-mode', () => false).value = status.proxyMode === true } catch { /* aborted SSR */ }

  // Setup wizard: only reachable while the instance needs one (no admin yet).
  if (!status.needsSetup && to.path === '/setup') return navigateTo('/login')

  // Guard: under rapid navigations an aborted SSR render can resume these
  // continuations after the Nuxt context is closed; the (already-discarded)
  // fetch then fails — swallow so it neither surfaces as an uncaught SSR error
  // nor spams [NUXT_E1001] into the server log. Pages surface their own
  // session/prefs errors when something is genuinely wrong.
  await load().catch(() => {})
  // must await: SSR renders prefs-dependent text (tab labels, threading);
  // an un-awaited load leaves SSR on DEFAULT_PREFS and hydration mismatches
  await loadPrefs().catch(() => {})

  if (to.path.startsWith('/admin') && user.value?.role !== 'admin') {
    return navigateTo(user.value ? '/inbox' : `/login?next=${encodeURIComponent(to.fullPath)}`)
  }
  if (to.path === '/login' && user.value) return navigateTo('/inbox')
})
