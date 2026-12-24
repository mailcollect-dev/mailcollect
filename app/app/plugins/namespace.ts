// Persists the active namespace (multiple inboxes) in the mc_ns cookie and the
// 'mc-namespace' useState; apiFetch reads the state to send
// X-MailCollect-Namespace on every API request (SSR + client).
export default defineNuxtPlugin(() => {
  const cookie = useCookie<string | null>('mc_ns', {
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 30,
    default: () => null,
  })
  const state = useState<string>('mc-namespace', () => 'default')
  if (cookie.value && typeof cookie.value === 'string') state.value = cookie.value
  watch(state, (value) => {
    cookie.value = value && value !== 'default' ? value : null
  })
})
