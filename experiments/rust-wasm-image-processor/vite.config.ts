import { cpSync, existsSync } from 'node:fs'
import { defineConfig } from 'vite'

const generatedDir = new URL('./generated', import.meta.url)
const distDir = new URL('./dist', import.meta.url)

/**
 * generated/ 是 build-wasm 的产物，不在 publicDir 里；
 * 它被 src/main.ts 用 `new URL('../generated/…', import.meta.url)` 相对引用，
 * 打包后模块位于 dist/assets/，所以必须落到 dist/generated/ 才解析得到。
 */
const copyGeneratedArtifacts = {
  name: 'copy-generated-artifacts',
  apply: 'build' as const,
  closeBundle() {
    if (!existsSync(generatedDir)) {
      this.warn('generated/ is missing — run scripts/build-wasm.mjs before building the wasm spike')
      return
    }
    cpSync(generatedDir, new URL('./generated', distDir), { recursive: true })
  },
}

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  publicDir: false,
  plugins: [copyGeneratedArtifacts],
  build: { outDir: 'dist', emptyOutDir: true },
})
