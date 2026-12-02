import { mkdir, readFile, rm } from 'node:fs/promises'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const processor = path.join(root, 'rust-processor')
const manifest = path.join(processor, 'Cargo.toml')
const lockfile = path.join(processor, 'Cargo.lock')
const generated = path.join(root, 'generated')

/** crate 名从 Cargo.toml 读：目录改名后产物名不会悄悄失配。 */
function readCrateName(toml) {
  const section = toml.split(/^\[/m).find((chunk) => chunk.startsWith('package]'))
  const name = section?.match(/^name\s*=\s*"([^"]+)"/m)?.[1]
  if (!name) throw new Error('Cargo.toml 缺少 [package] name: ' + manifest)
  return name
}

/** Cargo.lock 里锁定的依赖版本，用来给出可直接复制的安装命令。 */
function readLockedVersion(lock, crate) {
  for (const block of lock.split('[[package]]')) {
    const name = block.match(/^name = "([^"]+)"/m)?.[1]
    const version = block.match(/^version = "([^"]+)"/m)?.[1]
    if (name === crate && version) return version
  }
  return undefined
}

const crateName = readCrateName(await readFile(manifest, 'utf8'))
const artifactName = crateName.replace(/-/g, '_') + '.wasm'
const wasmTarget = path.join(processor, 'target', 'wasm32-unknown-unknown', 'release', artifactName)

/** 先确认工具链可用：直接 spawn 探测，不依赖 which（Windows 上没有）。 */
function requireTool(name, args, hint) {
  const probe = spawnSync(name, args, { stdio: 'ignore' })
  if (probe.error === undefined && probe.status === 0) return
  console.error('Missing required tool: ' + name + '. ' + hint)
  process.exit(1)
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' })
    child.on('error', reject)
    // close（不是 exit）：stdio 排空之后才算结束，否则日志会丢尾巴。
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(command + ' exited with ' + code)))
  })
}

const lockedBindgen = readLockedVersion(await readFile(lockfile, 'utf8').catch(() => ''), 'wasm-bindgen')

requireTool('cargo', ['--version'], 'Install Rust via https://rustup.rs, then run: rustup target add wasm32-unknown-unknown')
requireTool('wasm-bindgen', ['--version'], lockedBindgen === undefined
  ? 'Install the CLI with: cargo install wasm-bindgen-cli --locked'
  : 'CLI 版本必须与 Cargo.lock 里的 wasm-bindgen 一致（' + lockedBindgen + '）: cargo install wasm-bindgen-cli --version ' + lockedBindgen + ' --locked')

await run('cargo', [
  'build',
  '--manifest-path', manifest,
  '--target', 'wasm32-unknown-unknown',
  '--release',
  '--features', 'wasm-bindings',
  '--locked',
])

await rm(generated, { recursive: true, force: true })
await mkdir(generated, { recursive: true })
await run('wasm-bindgen', [wasmTarget, '--target', 'web', '--out-dir', generated, '--out-name', 'rust_wasm_processor'])
console.log('Generated Rust/WASM Image Processor facade in ' + path.relative(process.cwd(), generated))
