export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  return { ok: true, service: 'mailcollect-app-mock' }
})
