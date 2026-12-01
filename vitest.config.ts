import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['tests/setup/local-storage.ts'],
    environmentOptions: {
      // jsdom 需要一个非 opaque origin，否则 localStorage 在 v29 下不可用。
      jsdom: { url: 'http://localhost:3000/' },
    },
  },
})
