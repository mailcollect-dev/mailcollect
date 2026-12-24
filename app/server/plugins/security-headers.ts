// Remove the framework fingerprint header from rendered HTML responses
// (VH-08 informational finding: app pages advertised `x-powered-by: Nuxt`).
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', (response) => {
    const headers = (response as { headers?: Record<string, unknown> } | undefined)?.headers
    if (!headers) return
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'x-powered-by') delete headers[key]
    }
  })
})
