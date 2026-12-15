import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    server: {
      // @mailcollect/shared ships raw TS source — transform it instead of externalizing
      deps: { inline: [/@mailcollect\/shared/] },
    },
  },
})
