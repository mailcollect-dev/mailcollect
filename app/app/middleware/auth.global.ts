// Global guard: admin route gating + setup-wizard reachability.
// Zero-config rule (PROJECT_NOTES): a no-admin instance must NOT bounce
// visitors to /setup — anonymous visitors see the inbox immediately.
// /setup is only served when visited explicitly.
import { safeNextPath } from '#shared/utils/next'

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

  // must await: SSR renders prefs-dependent text (tab labels, threading);
  // an un-awaited load leaves SSR on DEFAULT_PREFS and hydration mismatches
  // Guard: a navigation aborted mid-SSR can resume these continuations after
  // the Nuxt context is closed; the (already-discarded) fetch then fails —
  // swallow so it neither surfaces as an uncaught SSR error nor spams
  // [NUXT_E1001] into the server log. Pages surface their own session/prefs
  // errors when something is genuinely wrong.
  const loadErr = await load().catch((e: unknown) => e as Error)

  // nits N1: deep link with an EXPIRED mc_at. The SPA has a silent-refresh
  // interceptor, but the guard runs first — and on an SSR navigation the
  // client interceptor never sees the 401. Without help, the expired token
  // reads as "signed out" and the deep link only survives via a /login
  // bounce. The httpOnly mc_rt cookie IS present on this request, so run the
  // same one-shot rotation here (useRequestFetch relays the rotated cookies
  // to the browser) and re-check the session before deciding anything.
  if (loadErr && user.value === null) {
    if (await refreshSessionOnce()) await load().catch(() => {})
  }

  await loadPrefs().catch(() => {})

  if (to.path.startsWith('/admin') && user.value?.role !== 'admin') {
    return navigateTo(user.value ? '/inbox' : `/login?next=${encodeURIComponent(to.fullPath)}`)
  }
  // nits N1: an authenticated visitor landing on /login?next=<deep link> keeps
  // the deep link — the next param must survive whichever recovery path won
  // (silent refresh, re-login, or simply arriving here with a live session).
  if (to.path === '/login' && user.value) {
    return navigateTo(safeNextPath(to.query.next) ?? '/inbox')
  }
})
