// Global guard: bootstrap redirect (/setup when no admin), admin route gating.
export default defineNuxtRouteMiddleware(async (to) => {
  const { user, load } = useSession()
  const { load: loadPrefs } = usePrefs()

  let status: { needsSetup: boolean }
  try {
    status = await $fetch('/api/v1/setup/status')
  } catch {
    return // backend down — render what we can; pages surface their own errors
  }

  if (status.needsSetup && to.path !== '/setup') return navigateTo('/setup')
  if (!status.needsSetup && to.path === '/setup') return navigateTo('/login')

  await load()
  void loadPrefs()

  if (to.path.startsWith('/admin') && user.value?.role !== 'admin') {
    return navigateTo(user.value ? '/inbox' : `/login?next=${encodeURIComponent(to.fullPath)}`)
  }
  if (to.path === '/login' && user.value) return navigateTo('/inbox')
})
