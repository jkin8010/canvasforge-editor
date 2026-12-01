import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  RUST_SOURCE_RELATIVE_DIR,
  SKIP_REBUILD_ENV,
  WASM_ARTIFACT_RELATIVE_PATH,
  WASM_BUILD_SCRIPT_RELATIVE_PATH,
  WASM_SYNC_MARKER_RELATIVE_PATH,
  decideSyncMarkerWrite,
  inspectWasmArtifact,
  runWasmFreshnessGuard,
  wasmFreshnessGuardPlugin,
  writeWasmSyncMarker,
  type WasmFreshnessGuardResult,
} from '../../playground/wasm-artifact-guard.js'

/**
 * FIX-LAB-02 回归：**"已同步"标记只能写在"产物确实对应当前源码"时**。
 *
 * 病根不在 `runWasmFreshnessGuard`（那部分是对的），而在 **插件对标记的写法**：
 * `buildStart` 无条件 `writeWasmSyncMarker(..., { skipArtifactHash: true })`、`closeBundle` 再无条件写一次。
 * 后果（Codex 复审阻塞项 + Lead 独立复现）：源码变了、产物是旧的，只要**跳过**（`CANVASFORGE_SKIP_WASM_REBUILD=1`）
 * 或**重建失败后继续**，一次构建就会把 `sourcesSha256=新源码` 写进标记，下一次检查便把**旧产物**报成
 * `current` —— 陈旧保护被绕过。
 *
 * 本文件刻意**驱动真实插件钩子**（`configResolved`/`buildStart`/`closeBundle`），而不是只测纯函数：
 * 绕过正发生在插件这一层。可证伪点：
 *  - 若 `buildStart`/`closeBundle` 恢复为无条件写标记（或用 `skipArtifactHash` 绕过产物哈希），
 *    第 1/2/3 条用例立即变红（跳过/失败后状态会被洗成 `current`）；
 *  - 若把"确实重建成功"这一条门控去掉，第 4 条的"合法重建 ⇒ current"会红。
 */

const ARTIFACT_BYTES = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 2, 3, 4])

/** 桩构建脚本：写出产物并 exit 0；`PROBE_BUILD_FAIL=1` 时 exit 3（不触碰既有产物）。 */
const STUB_BUILD_SCRIPT = `import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
if (process.env.PROBE_BUILD_FAIL === '1') process.exit(3)
const target = '${WASM_ARTIFACT_RELATIVE_PATH}'
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, Buffer.from(process.env.PROBE_BUILD_STAMP ?? 'stub-artifact'))
`

function createTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'canvasforge-wasm-marker-'))
  mkdirSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src'), { recursive: true })
  writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'Cargo.toml'), '[package]\nname = "probe"\nversion = "0.1.0"\n')
  writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src', 'lib.rs'), 'pub fn probe() -> u8 { 1 }\n')
  mkdirSync(dirname(join(root, WASM_BUILD_SCRIPT_RELATIVE_PATH)), { recursive: true })
  writeFileSync(join(root, WASM_BUILD_SCRIPT_RELATIVE_PATH), STUB_BUILD_SCRIPT)
  return root
}

function artifactPath(root: string): string {
  return join(root, WASM_ARTIFACT_RELATIVE_PATH)
}

function markerPath(root: string): string {
  return join(root, WASM_SYNC_MARKER_RELATIVE_PATH)
}

function seedArtifact(root: string, bytes = ARTIFACT_BYTES): void {
  mkdirSync(dirname(artifactPath(root)), { recursive: true })
  writeFileSync(artifactPath(root), bytes)
}

/** 让产物 mtime 晚于源码（模拟 `git checkout` / `cp -R` 之后的形态）。 */
function makeArtifactNewest(root: string): void {
  const future = new Date(Date.now() + 600_000)
  utimesSync(artifactPath(root), future, future)
}

/** 先落一份产物、让它"新"，再写一份**真实产物哈希**的标记（等价于一次合法重建之后的落盘状态）。 */
function seedSynced(root: string): void {
  seedArtifact(root)
  makeArtifactNewest(root)
  writeWasmSyncMarker(root)
}

/** 改动 Rust 源码**内容**（不依赖 mtime 的陈旧信号）。 */
function mutateSource(root: string): void {
  writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src', 'lib.rs'), 'pub fn probe() -> u8 { 2 }\n')
}

function newestSourceMtimeMs(root: string): number {
  return ['Cargo.toml', 'src/lib.rs'].reduce(
    (newest, relative) => Math.max(newest, statSync(join(root, RUST_SOURCE_RELATIVE_DIR, relative)).mtimeMs),
    0,
  )
}

interface PluginHooks {
  buildStart(): void
  closeBundle(): void
}

/** 直接驱动插件钩子（与 Vite 调用同一批函数），`command` 决定 dev/build 路径。 */
function pluginHooks(root: string, command: 'build' | 'serve'): PluginHooks {
  const plugin = wasmFreshnessGuardPlugin()
  const configResolved = plugin.configResolved as unknown as (config: { root: string; command: 'build' | 'serve' }) => void
  configResolved({ root, command })
  return {
    buildStart: () => (plugin.buildStart as unknown as () => void).call(plugin),
    closeBundle: () => (plugin.closeBundle as unknown as () => void).call(plugin),
  }
}

let root: string

beforeEach(() => {
  root = createTree()
  // 守卫自己的诊断会打到 console；这里静音，避免把测试输出淹掉（断言不依赖日志文本）。
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env[SKIP_REBUILD_ENV]
  delete process.env.PROBE_BUILD_FAIL
  delete process.env.PROBE_BUILD_STAMP
  rmSync(root, { recursive: true, force: true })
})

describe('FIX-LAB-02 — sync marker must never whitelist a stale artifact', () => {
  it('1) a build with CANVASFORGE_SKIP_WASM_REBUILD=1 leaves a stale artifact stale, not current', () => {
    seedSynced(root)
    mutateSource(root)
    makeArtifactNewest(root)
    const markerBefore = readFileSync(markerPath(root), 'utf8')
    process.env[SKIP_REBUILD_ENV] = '1'

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    hooks.closeBundle()

    // 标记不得被（重）写：它记的是"新源码 + 旧产物"，本身就是错误断言。
    expect(readFileSync(markerPath(root), 'utf8')).toBe(markerBefore)
    expect(inspectWasmArtifact(root).state).not.toBe('current')

    // 第二次同样命令也不得被"洗白"（这正是 Codex/Lead 复现的第二步）。
    const second = pluginHooks(root, 'build')
    second.buildStart()
    second.closeBundle()
    expect(inspectWasmArtifact(root).state).toBe('sources-changed')
  })

  it('1b) a skipped build preserves the previous marker even though Vite wipes outDir', () => {
    seedSynced(root)
    mutateSource(root)
    makeArtifactNewest(root)
    const markerBefore = readFileSync(markerPath(root), 'utf8')
    process.env[SKIP_REBUILD_ENV] = '1'

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    // Vite 在构建期会清空 outDir —— 标记就住在 playground/dist/ 里。
    rmSync(markerPath(root), { force: true })
    hooks.closeBundle()

    // 既有的"上次同步于哪份源码"这一事实必须被原样保留（不能凭空产生新断言，也不能丢诊断）。
    expect(readFileSync(markerPath(root), 'utf8')).toBe(markerBefore)
    expect(inspectWasmArtifact(root).state).toBe('sources-changed')
  })

  it('1c) a skipped build never fabricates a marker when none existed', () => {
    seedArtifact(root)
    makeArtifactNewest(root)
    process.env[SKIP_REBUILD_ENV] = '1'

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    hooks.closeBundle()

    expect(() => readFileSync(markerPath(root), 'utf8')).toThrow()
    expect(inspectWasmArtifact(root).state).toBe('no-marker')
  })

  it('2) a failed rebuild that continues must not write a marker either', () => {
    seedSynced(root)
    mutateSource(root)
    makeArtifactNewest(root)
    const markerBefore = readFileSync(markerPath(root), 'utf8')
    process.env.PROBE_BUILD_FAIL = '1'

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    hooks.closeBundle()

    expect(readFileSync(markerPath(root), 'utf8')).toBe(markerBefore)
    expect(inspectWasmArtifact(root).state).not.toBe('current')
  })

  it('3) a fresher artifact mtime cannot whitelist stale sources', () => {
    seedSynced(root)
    mutateSource(root)
    makeArtifactNewest(root)
    // 前提：产物 mtime **确实**晚于源码 —— 单看 mtime 会误判为"新"。
    expect(statSync(artifactPath(root)).mtimeMs).toBeGreaterThan(newestSourceMtimeMs(root))
    process.env[SKIP_REBUILD_ENV] = '1'

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    hooks.closeBundle()

    expect(inspectWasmArtifact(root).state).toBe('sources-changed')
    expect(inspectWasmArtifact(root).state).not.toBe('current')
  })

  it('4a) a real rebuild writes the marker and lands on current', () => {
    process.env.PROBE_BUILD_STAMP = 'rebuilt-artifact'
    seedArtifact(root, new Uint8Array([1]))
    utimesSync(artifactPath(root), new Date(Date.now() - 600_000), new Date(Date.now() - 600_000))
    expect(inspectWasmArtifact(root).state).toBe('artifact-older')

    const hooks = pluginHooks(root, 'build')
    hooks.buildStart()
    hooks.closeBundle()

    expect(readFileSync(artifactPath(root), 'utf8')).toBe('rebuilt-artifact')
    const marker = JSON.parse(readFileSync(markerPath(root), 'utf8')) as { sourcesSha256: string; artifactSha256: string }
    expect(marker.artifactSha256).not.toBe('skipped')
    expect(inspectWasmArtifact(root).state).toBe('current')
  })

  it('4b) an already-current artifact stays current after a run', () => {
    seedSynced(root)
    expect(inspectWasmArtifact(root).state).toBe('current')

    const hooks = pluginHooks(root, 'serve')
    hooks.buildStart()

    const inspection = inspectWasmArtifact(root)
    expect(inspection.state).toBe('current')
    expect(inspection.marker?.sourcesSha256).toBe(inspection.currentSourcesSha256)
  })

  it('4c) a missing artifact still hard-fails the build hook', () => {
    // 产物缺失且重建不可用 ⇒ 必须硬报错（不能带着缺失的产物继续构建）。
    process.env.PROBE_BUILD_FAIL = '1'
    const hooks = pluginHooks(root, 'build')
    expect(() => hooks.buildStart()).toThrow(/Rust\/WASM artifact is required/)
  })
})

describe('decideSyncMarkerWrite — the pure write-marker decision', () => {
  const base: WasmFreshnessGuardResult = {
    ok: true,
    initial: 'sources-changed',
    state: 'sources-changed',
    rebuilt: false,
    artifactNewerThanSources: true,
    detail: 'skipped',
  }

  it('refuses to write after a skipped rebuild of a stale artifact', () => {
    expect(decideSyncMarkerWrite(base).write).toBe(false)
  })

  it('refuses to write after a failed rebuild of a stale artifact', () => {
    expect(decideSyncMarkerWrite({ ...base, initial: 'artifact-older', state: 'artifact-older', artifactNewerThanSources: false }).write).toBe(false)
  })

  it('refuses to write when the artifact never proved to match the sources (no-marker)', () => {
    expect(decideSyncMarkerWrite({ ...base, initial: 'no-marker', state: 'no-marker' }).write).toBe(false)
  })

  it('writes after a real rebuild of the current sources', () => {
    const decision = decideSyncMarkerWrite({ ...base, rebuilt: true, state: 'no-marker' })
    expect(decision.write).toBe(true)
    expect(decision.reason).toContain('real rebuild')
  })

  it('writes when the artifact was already current before the run', () => {
    const decision = decideSyncMarkerWrite({ ...base, initial: 'current', state: 'current' })
    expect(decision.write).toBe(true)
    expect(decision.reason).toContain('already current')
  })

  it('never writes when the guard failed (artifact missing)', () => {
    expect(decideSyncMarkerWrite({ ...base, ok: false, initial: 'missing', state: 'missing', artifactNewerThanSources: false }).write).toBe(false)
  })

  it('does not write when a rebuild reported success but the artifact is still older than the sources', () => {
    expect(decideSyncMarkerWrite({ ...base, rebuilt: true, artifactNewerThanSources: false }).write).toBe(false)
  })

  it('matches the real runner: skip ⇒ no write, real rebuild ⇒ write', () => {
    seedSynced(root)
    mutateSource(root)
    makeArtifactNewest(root)
    const skipped = runWasmFreshnessGuard({ root, rebuild: true, skipRebuild: true, log: () => undefined, warn: () => undefined })
    expect(decideSyncMarkerWrite(skipped).write).toBe(false)

    process.env.PROBE_BUILD_STAMP = 'decision-probe'
    const rebuilt = runWasmFreshnessGuard({ root, rebuild: true, log: () => undefined, warn: () => undefined })
    expect(rebuilt.rebuilt).toBe(true)
    expect(decideSyncMarkerWrite(rebuilt).write).toBe(true)
  })
})
