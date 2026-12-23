export default defineNuxtConfig({
  modules: ['@nuxt/ui'],
  // Nuxt UI v3 requires an explicit Tailwind v4 entry (see assets/css/main.css).
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  // Baseline security headers on UI responses (pentest PT-05; mirrors the
  // backend API hooks). CSP/HSTS remain operator concerns behind TLS.
  routeRules: {
    '/**': {
      headers: {
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      },
    },
  },
  compatibilityDate: '2026-12-14',
  nitro: {
    // server/error.ts is NOT auto-picked in Nuxt 4.7 prod builds; without this
    // the prod wire format falls back to h3 debug serialization instead of the
    // shared top-level ErrorEnvelope (ARCHITECTURE §3).
    errorHandler: './server/error.ts',
    // perf: pre-compress _nuxt static chunks (brotli + gzip) so the node
    // server negotiates Content-Encoding instead of shipping ~800 kB raw.
    compressPublicAssets: true,
    // Nuxt 4.7 leaves this off by default; without it the dev server never
    // routes HTTP `upgrade` events to crossws and /api/v1/ws answers 426.
    experimental: { websocket: true },
  },
  app: {
    head: {
      title: 'MailCollect',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
    },
  },
})
