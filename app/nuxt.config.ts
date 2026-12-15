export default defineNuxtConfig({
  modules: ['@nuxt/ui'],
  devtools: { enabled: false },
  compatibilityDate: '2026-12-14',
  app: {
    head: {
      title: 'MailCollect',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
})
