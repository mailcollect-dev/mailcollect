// Mock analysis view: no async worker in the static demo — reports the
// no-sidecar shape and honors the linkCheckEnabled instance setting.
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const msg = db().messages.find(m => m.id === id)
  if (!msg || !isVisibleTo(msg, user)) fail('NOT_FOUND', 'Message not found')
  const linkCheckEnabled = db().settings.linkCheckEnabled !== false
  return {
    linkCheckEnabled,
    links: null,
    compat: null,
    spam: null,
    screenshots: null,
    capabilities: { linkCheck: linkCheckEnabled, spam: false, screenshots: false },
  }
})
