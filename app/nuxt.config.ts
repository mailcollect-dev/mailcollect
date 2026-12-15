export default defineNuxtConfig({
  modules: ['@nuxt/ui'],
  // Nuxt UI v3 requires an explicit Tailwind v4 entry (see assets/css/main.css).
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  compatibilityDate: '2026-12-14',
  nitro: {
    // Nuxt 4.7 leaves this off by default; without it the dev server never
    // routes HTTP `upgrade` events to crossws and /api/v1/ws answers 426.
    experimental: { websocket: true },
  },
  app: {
    head: {
      title: 'MailCollect',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
})
