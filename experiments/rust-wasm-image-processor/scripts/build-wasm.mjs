import { mkdir, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const processor = path.join(root, 'rust-processor')
const wasmTarget = path.join(processor, 'target', 'wasm32-unknown-unknown', 'release', 'canvasforge_rust_wasm_image_processor.wasm')
const generated = path.join(root, 'generated')

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)))
  })
}

await run('cargo', [
  'build',
  '--manifest-path', path.join(processor, 'Cargo.toml'),
  '--target', 'wasm32-unknown-unknown',
  '--release',
  '--features', 'wasm-bindings',
  '--locked',
])

await rm(generated, { recursive: true, force: true })
await mkdir(generated, { recursive: true })
await run('wasm-bindgen', [wasmTarget, '--target', 'web', '--out-dir', generated, '--out-name', 'rust_wasm_processor'])
console.log(`Generated Rust/WASM Image Processor facade in ${path.relative(process.cwd(), generated)}`)
