import { existsSync } from 'node:fs'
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

/**
 * Cargo.lock 里锁定的依赖版本，用来给出可直接复制的安装命令。
 *
 * 同一个 crate 在锁文件里可以出现多个版本（直接依赖 + 精确 pin 的传递依赖），
 * 所以返回全部版本：CLI 只要与其中任意一个一致，就是这次构建真正用的那个。
 */
function readLockedVersions(lock, crate) {
  const versions = new Set()
  for (const block of lock.split('[[package]]')) {
    const name = block.match(/^name = "([^"]+)"/m)?.[1]
    const version = block.match(/^version = "([^"]+)"/m)?.[1]
    if (name === crate && version) versions.add(version)
  }
  return [...versions]
}

const crateName = readCrateName(await readFile(manifest, 'utf8'))
const artifactName = crateName.replace(/-/g, '_') + '.wasm'
const wasmTarget = path.join(processor, 'target', 'wasm32-unknown-unknown', 'release', artifactName)

/** 先确认工具链可用：直接 spawn 探测，不依赖 which（Windows 上没有）。 */
function requireTool(name, args, hint, expectVersions) {
  // 收 stdout 与 stderr：hint 里承诺「CLI 版本必须与 Cargo.lock 一致」，不读版本就没法兑现；
  // 工具在但探测失败时，stderr 才是唯一能说明原因的东西。
  const probe = spawnSync(name, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
  if (probe.error !== undefined || probe.status !== 0) {
    const detail = String(probe.stderr ?? '').trim()
    const reason = probe.error !== undefined ? 'not found' : 'exited with ' + probe.status
    console.error('Missing required tool: ' + name + ' (' + reason + '). ' + hint + (detail === '' ? '' : '\n' + detail))
    process.exit(1)
  }
  if (expectVersions === undefined || expectVersions.length === 0) return
  const found = String(probe.stdout ?? '').match(/(\d+\.\d+\.\d+(?:-[\w.]+)?)/)?.[1]
  if (found === undefined || !expectVersions.includes(found)) {
    console.error('wasm-bindgen CLI is ' + (found ?? 'unknown') + ' but Cargo.lock pins ' + expectVersions.join(' / ') + '. ' + hint)
    process.exit(1)
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit' })
    child.on('error', reject)
    // close（不是 exit）：stdio 排空之后才算结束，否则日志会丢尾巴。
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(command + ' exited with ' + code)))
  })
}

// 读不到 lockfile 时不能静默降级成「不校验版本」：那正是这个闸门要防的错配。
// 只有「文件不存在」算可接受（例如刚 checkout 还没跑过 cargo），且要显式告知跳过了校验。
const lock = await readFile(lockfile, 'utf8').catch((error) => {
  if (error?.code === 'ENOENT') {
    console.warn('No Cargo.lock at ' + path.relative(process.cwd(), lockfile) + ' — the wasm-bindgen version check is skipped until the lockfile exists.')
    return undefined
  }
  throw error
})
const lockedBindgen = lock === undefined ? [] : readLockedVersions(lock, 'wasm-bindgen')

requireTool('cargo', ['--version'], 'Install Rust via https://rustup.rs, then run: rustup target add wasm32-unknown-unknown')
requireTool('wasm-bindgen', ['--version'], lockedBindgen.length === 0
  ? 'Install the CLI with: cargo install wasm-bindgen-cli --locked'
  : 'The CLI version must match Cargo.lock (' + lockedBindgen.join(' / ') + '): cargo install wasm-bindgen-cli --version ' + lockedBindgen[0] + ' --locked',
  lockedBindgen)

await run('cargo', [
  'build',
  '--manifest-path', manifest,
  '--target', 'wasm32-unknown-unknown',
  '--release',
  '--features', 'wasm-bindings',
  // 没有锁文件时 --locked 必定失败（cargo 要求先更新锁），所以只在这条降级路径上放开。
  ...(lock === undefined ? [] : ['--locked']),
])

// cargo 用 [lib] name 命名 cdylib 产物；只在 [package] name 上做推导，一旦有人加了 [lib] name
// 就会指着一个 cargo 从不生成的文件，最后表现为 wasm-bindgen 的 ENOENT。
if (!existsSync(wasmTarget)) {
  console.error('cargo produced no artifact at ' + path.relative(process.cwd(), wasmTarget) + ' — the cdylib name may come from [lib] name rather than [package] name.')
  process.exit(1)
}

await rm(generated, { recursive: true, force: true })
await mkdir(generated, { recursive: true })
await run('wasm-bindgen', [wasmTarget, '--target', 'web', '--out-dir', generated, '--out-name', 'rust_wasm_processor'])
console.log('Generated Rust/WASM Image Processor facade in ' + path.relative(process.cwd(), generated))
