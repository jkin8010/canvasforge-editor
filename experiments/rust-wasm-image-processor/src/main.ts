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
const loadFacade = facadeMode === 'wasm'
  ? createRustWasmLoader(async () => {
      const modulePath = '../generated/rust_wasm_processor.js'
      return await import(/* @vite-ignore */ modulePath) as unknown as RustWasmModule
    })
  : undefined
const bridge = new RustWasmBridge(loadFacade)
if (!status || !diagnostics || !canvas) throw new Error('Rust/WASM Image Processor spike markup is incomplete.')

try {
  const result = await bridge.init(canvas)
  status.textContent = `Ready · ${result.version}`
  if (facadeMode === 'wasm') {
    await bridge.openDocument(JSON.stringify({ name: 'WASM Smoke', width: 640, height: 360, background: [255, 255, 255, 255] }))
    const rgba = await bridge.render({ x: 0, y: 0, width: 640, height: 360 })
    canvas.width = 640
    canvas.height = 360
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), 640, 360), 0, 0)
    const exported = await bridge.export({ name: 'rust-wasm-smoke.png' })
    await bridge.openDocument(exported)
    const importedRgba = await bridge.render({ x: 0, y: 0, width: 640, height: 360 })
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
