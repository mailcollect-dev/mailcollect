// Global guard: admin route gating + setup-wizard reachability.
// Zero-config rule (PROJECT_NOTES): a no-admin instance must NOT bounce
// visitors to /setup — anonymous visitors see the inbox immediately.
// /setup is only served when visited explicitly.
export default defineNuxtRouteMiddleware(async (to) => {
  const { user, load } = useSession()
  const { load: loadPrefs } = usePrefs()

  let status: { needsSetup: boolean }
  try {
    status = await $fetch('/api/v1/auth/setup-status')
  } catch {
    return // backend down — render what we can; pages surface their own errors
  }

  // Setup wizard: only reachable while the instance needs one (no admin yet).
  if (!status.needsSetup && to.path === '/setup') return navigateTo('/login')

  await load()
  // must await: SSR renders prefs-dependent text (tab labels, threading);
  // an un-awaited load leaves SSR on DEFAULT_PREFS and hydration mismatches
  await loadPrefs()

  if (to.path.startsWith('/admin') && user.value?.role !== 'admin') {
    return navigateTo(user.value ? '/inbox' : `/login?next=${encodeURIComponent(to.fullPath)}`)
  }
  if (to.path === '/login' && user.value) return navigateTo('/inbox')
})
