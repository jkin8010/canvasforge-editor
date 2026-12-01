import { defineConfig } from 'vite'

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  publicDir: false,
  build: { outDir: 'dist', emptyOutDir: true },
})
