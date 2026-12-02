import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { wasmFreshnessGuardPlugin } from './wasm-artifact-guard.js'

export default defineConfig({
  root: resolve(__dirname),
  // The generated facade is dynamically imported, so expose its sibling WASM
  // binary as a stable static resource for both dev and preview servers.
  publicDir: resolve(__dirname, '..', 'experiments', 'rust-wasm-image-processor', 'generated'),
  // FIX-LAB-01（§1）：dev/build 前先重建 Rust/WASM 产物，避免"跑到旧 WASM 还一切正常"。
  // `vite preview` 只服务 dist，不参与重建（插件用 `configurePreviewServer` 判定 preview）。
  plugins: [wasmFreshnessGuardPlugin(), react()],
  resolve: {
    alias: {
      '@jkin8010/canvasforge-editor/core': resolve(__dirname, '..', 'src', 'core', 'index.ts'),
      '@jkin8010/canvasforge-editor/react': resolve(__dirname, '..', 'src', 'react', 'index.ts'),
      '@jkin8010/canvasforge-editor/react/styles.css': resolve(__dirname, '..', 'src', 'react', 'styles.css'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist'),
  },
  server: {
    host: '127.0.0.1',
    port: 4088,
  },
  preview: {
    host: '127.0.0.1',
    // Playwright 的 webServer 以 `http://127.0.0.1:4173` 作为 baseURL 轮询，preview 必须
    // 落在同一端口，否则 E2E 会在 60 s 内拿不到服务并整体超时（不是用例失败）。
    // `strictPort` 让端口被占用时直接报错，而不是 Vite 默认顺延到 4089 后静默失联。
    port: 4173,
    strictPort: true,
  },
})
