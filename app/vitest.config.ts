import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // Nuxt auto-alias used by composables (DEFAULT_PREFS etc.); vitest must
    // resolve it too for unit tests that import app/ sources directly.
    alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    server: {
      // @mailcollect/shared ships raw TS source — transform it instead of externalizing
      deps: { inline: [/@mailcollect\/shared/] },
    },
  },
})
