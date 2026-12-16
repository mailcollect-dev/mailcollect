import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/__tests__/**/*.test.ts'],
    // Every CLI case is a cold `node --import tsx` spawn on Windows plus a
    // real HTTP round-trip; the wait-timeout case adds its own seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
})
