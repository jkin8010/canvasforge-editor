import { cpSync, existsSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const generatedDir = new URL('./generated', import.meta.url)
/** 由 configResolved 填：`build.outDir` 可能被 CLI/mode 配置改写，不能硬编码 dist。 */
let resolvedOutDir = path.resolve(new URL('.', import.meta.url).pathname, 'dist')

/**
 * generated/ 是 build-wasm 的产物，不在 publicDir 里；
 * 它被 src/main.ts 用 `new URL('../generated/…', import.meta.url)` 相对引用，
 * 打包后模块位于 dist/assets/，所以必须落到 dist/generated/ 才解析得到。
 */
const copyGeneratedArtifacts: Plugin = {
  name: 'copy-generated-artifacts',
  apply: 'build',
  configResolved(config) {
    resolvedOutDir = path.resolve(config.root, config.build.outDir)
  },
  closeBundle() {
    if (!existsSync(generatedDir)) {
      this.warn('generated/ is missing — run scripts/build-wasm.mjs before building the wasm spike')
      return
    }
    cpSync(generatedDir, path.join(resolvedOutDir, 'generated'), { recursive: true })
  },
}

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  publicDir: false,
  plugins: [copyGeneratedArtifacts],
  build: { outDir: 'dist', emptyOutDir: true },
})
