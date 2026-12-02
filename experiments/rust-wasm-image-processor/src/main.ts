import { RustWasmBridge, RustWasmBridgeError } from './rust-wasm-bridge.js'
import { createRustWasmLoader, type RustWasmModule } from './rust-wasm-loader.js'

const root = document.querySelector<HTMLElement>('#app')
if (!root) throw new Error('Rust/WASM Image Processor spike requires an #app element.')

root.innerHTML = `
  <main class="spike-shell">
    <section class="spike-card">
      <p class="eyebrow">canvasforge editor / engine spike</p>
      <h1>Rust/WASM Image Processor boundary</h1>
      <p id="status">Initializing the canvasforge bridge…</p>
      <canvas id="canvas" aria-label="Rust/WASM processor render surface"></canvas>
      <pre id="diagnostics" aria-live="polite"></pre>
    </section>
  </main>
`

const status = document.querySelector<HTMLElement>('#status')
const diagnostics = document.querySelector<HTMLElement>('#diagnostics')
const canvas = document.querySelector<HTMLCanvasElement>('#canvas')
const facadeMode = new URLSearchParams(location.search).get('facade')
const DEMO_WIDTH = 640
const DEMO_HEIGHT = 360
const DEMO_EXPORT_NAME = 'rust-wasm-smoke.png'
const loadFacade = facadeMode === 'wasm'
  ? createRustWasmLoader(async () => {
      // 以本模块为锚点解析产物路径，避免相对路径随页面 URL 深度漂移。
      // @vite-ignore 同样要挡住 new URL 的静态改写：否则产物会被发射成 dist/assets/ 里的哈希副本，
      // 它内部的 wasm 相对路径就指向不存在的文件，只有生产构建会坏。
      const modulePath = new URL(/* @vite-ignore */ '../generated/rust_wasm_processor.js', import.meta.url).href
      return await import(/* @vite-ignore */ modulePath) as unknown as RustWasmModule
    })
  : undefined
const bridge = new RustWasmBridge(loadFacade)
if (!status || !diagnostics || !canvas) throw new Error('Rust/WASM Image Processor spike markup is incomplete.')

try {
  const result = await bridge.init(canvas)
  status.textContent = `Ready · ${result.version}`
  if (facadeMode === 'wasm') {
    await bridge.openDocument(JSON.stringify({ name: 'WASM Smoke', width: DEMO_WIDTH, height: DEMO_HEIGHT, background: [255, 255, 255, 255] }))
    const rgba = await bridge.render({ x: 0, y: 0, width: DEMO_WIDTH, height: DEMO_HEIGHT })
    canvas.width = DEMO_WIDTH
    canvas.height = DEMO_HEIGHT
    const context = canvas.getContext('2d')
    // 可选链会在拿不到 2d context 时静默跳过绘制，而下一行仍然报告渲染成功。
    if (context === null) throw new Error('canvas 2d context is unavailable — smoke render cannot be verified')
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), DEMO_WIDTH, DEMO_HEIGHT), 0, 0)
    const exported = await bridge.export({ name: DEMO_EXPORT_NAME })
    await bridge.openDocument(exported)
    const importedRgba = await bridge.render({ x: 0, y: 0, width: DEMO_WIDTH, height: DEMO_HEIGHT })
    diagnostics.textContent = `Real Rust/WASM CPU render · ${rgba.byteLength} RGBA bytes · PNG export ${exported.byteLength} bytes · PNG import ${importedRgba.byteLength} RGBA bytes`
  } else {
    diagnostics.textContent = 'The injected facade is ready for document, command, render and export probes.'
  }
} catch (error) {
  const message = error instanceof RustWasmBridgeError ? `${error.code}: ${error.message}` : String(error)
  status.textContent = 'Facade unavailable'
  const cause = error instanceof RustWasmBridgeError && error.cause ? `\nCause: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}` : ''
  diagnostics.textContent = `${message}${cause}`
}
