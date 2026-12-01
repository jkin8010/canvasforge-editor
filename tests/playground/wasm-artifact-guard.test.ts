import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  RUST_SOURCE_RELATIVE_DIR,
  SKIP_REBUILD_ENV,
  WASM_ARTIFACT_RELATIVE_PATH,
  WASM_BUILD_SCRIPT_RELATIVE_PATH,
  WASM_SYNC_MARKER_RELATIVE_PATH,
  describeWasmArtifactState,
  inspectWasmArtifact,
  runWasmFreshnessGuard,
  writeWasmSyncMarker,
} from '../../playground/wasm-artifact-guard.js'

/**
 * FIX-LAB-01（§1）单元测试：陈旧 WASM 保护。
 *
 * 这些用例都在**临时目录**里构造一个最小"编辑器树"（不碰真实 `experiments/**`），因此
 * "重建"只跑桩脚本。可证伪点（任一处回退 ⇒ 对应用例红）：
 *  - `inspectWasmArtifact` 不再看内容哈希、只看 mtime ⇒ "只改 mtime 不改内容"用例红；
 *  - 源码内容变化后仍报 `current` ⇒ "sources-changed" 用例红；
 *  - `rebuild: false`（preview）仍重建 / 缺失产物不报错 ⇒ 对应用例红。
 */

const ARTIFACT_BYTES = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 1, 2, 3, 4])

/** 桩构建脚本：写出一份"WASM 产物"，成功时 exit 0；`PROBE_BUILD_FAIL=1` 时 exit 3。 */
const STUB_BUILD_SCRIPT = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
if (process.env.PROBE_BUILD_FAIL === '1') process.exit(3)
const target = '${WASM_ARTIFACT_RELATIVE_PATH}'
mkdirSync(dirname(target), { recursive: true })
const stamp = process.env.PROBE_BUILD_STAMP ?? 'stub-artifact'
writeFileSync(target, Buffer.from(stamp))
`

function createTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'canvasforge-wasm-guard-'))
  mkdirSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src'), { recursive: true })
  writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'Cargo.toml'), '[package]\nname = "probe"\nversion = "0.1.0"\n')
  writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src', 'lib.rs'), 'pub fn probe() -> u8 { 1 }\n')
  mkdirSync(dirname(join(root, WASM_BUILD_SCRIPT_RELATIVE_PATH)), { recursive: true })
  writeFileSync(join(root, WASM_BUILD_SCRIPT_RELATIVE_PATH), STUB_BUILD_SCRIPT)
  return root
}

function seedArtifact(root: string, bytes = ARTIFACT_BYTES): void {
  const path = join(root, WASM_ARTIFACT_RELATIVE_PATH)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
}

/** 让产物"新于"全部源码（模拟刚构建过）。 */
function makeArtifactNewest(root: string): void {
  const future = new Date(Date.now() + 60_000)
  utimesSync(join(root, WASM_ARTIFACT_RELATIVE_PATH), future, future)
}

function setSourceMtime(root: string, offsetMs: number): void {
  const when = new Date(Date.now() + offsetMs)
  for (const file of ['Cargo.toml', 'src/lib.rs']) {
    utimesSync(join(root, RUST_SOURCE_RELATIVE_DIR, file), when, when)
  }
}

function seedSynced(root: string): void {
  makeArtifactNewest(root)
  // 与生产路径一致：标记记录**产物真实哈希**（FIX-LAB-02 之后已不存在"跳过产物哈希"的旁路）。
  writeWasmSyncMarker(root)
}

let root: string

beforeEach(() => {
  root = createTree()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('inspectWasmArtifact (§1 staleness guard)', () => {
  it('reports "missing" when the artifact does not exist', () => {
    const inspection = inspectWasmArtifact(root)
    expect(inspection.state).toBe('missing')
    expect(inspection.artifactBytes).toBe(0)
    expect(describeWasmArtifactState(inspection.state)).toContain('missing')
  })

  it('reports "no-marker" for an artifact that is newer than the sources but has no sync marker', () => {
    seedArtifact(root)
    makeArtifactNewest(root)
    expect(inspectWasmArtifact(root).state).toBe('no-marker')
  })

  it('reports "current" once the marker records the current Rust source hash', () => {
    seedArtifact(root)
    seedSynced(root)
    expect(inspectWasmArtifact(root).state).toBe('current')
  })

  it('reports "sources-changed" when Rust source content changes after the marker was written', () => {
    seedArtifact(root)
    seedSynced(root)
    writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src', 'lib.rs'), 'pub fn probe() -> u8 { 2 }\n')
    makeArtifactNewest(root)
    expect(inspectWasmArtifact(root).state).toBe('sources-changed')
  })

  it('stays "current" when only mtimes are refreshed (the git checkout / cp -R case a mtime-only rule would misreport)', () => {
    seedArtifact(root)
    seedSynced(root)
    // 内容一字不改，只把源码 mtime 刷新（+30s），产物仍不旧于源码 —— 这正是 `git checkout`/`cp -R`
    // 之后的形态：所有文件 mtime 都被刷成"现在"。若判定只看 mtime，这里会被误判为需要重建。
    setSourceMtime(root, 30_000)
    expect(inspectWasmArtifact(root).state).toBe('current')
  })

  it('reports "artifact-older" when the artifact predates the sources', () => {
    seedArtifact(root)
    seedSynced(root)
    setSourceMtime(root, 600_000)
    expect(inspectWasmArtifact(root).state).toBe('artifact-older')
  })
})

describe('runWasmFreshnessGuard (§1)', () => {
  it('fails (ok: false) when the artifact is missing, even with the rebuild skipped', () => {
    const result = runWasmFreshnessGuard({ root, rebuild: true, skipRebuild: true, log: () => undefined, warn: () => undefined })
    expect(result.ok).toBe(false)
    expect(result.state).toBe('missing')
    expect(result.rebuilt).toBe(false)
  })

  it('rebuilds via the build script when the marker is absent, then reports the artifact as freshly written', () => {
    process.env.PROBE_BUILD_STAMP = 'rebuilt-by-guard'
    try {
      const result = runWasmFreshnessGuard({ root, rebuild: true, log: () => undefined, warn: () => undefined })
      expect(result.ok).toBe(true)
      expect(result.rebuilt).toBe(true)
      expect(readFileSync(join(root, WASM_ARTIFACT_RELATIVE_PATH), 'utf8')).toBe('rebuilt-by-guard')
    } finally {
      delete process.env.PROBE_BUILD_STAMP
    }
  })

  it('warns and continues when the rebuild fails but an artifact already exists', () => {
    seedArtifact(root)
    makeArtifactNewest(root)
    process.env.PROBE_BUILD_FAIL = '1'
    const warnings: string[] = []
    try {
      const result = runWasmFreshnessGuard({ root, rebuild: true, log: () => undefined, warn: (message) => warnings.push(message) })
      expect(result.ok).toBe(true)
      expect(result.rebuilt).toBe(false)
      expect(warnings.join('\n')).toContain('WASM rebuild failed')
      expect(readFileSync(join(root, WASM_ARTIFACT_RELATIVE_PATH))).toEqual(Buffer.from(ARTIFACT_BYTES))
    } finally {
      delete process.env.PROBE_BUILD_FAIL
    }
  })

  it(`skips the rebuild when ${SKIP_REBUILD_ENV} is set and the artifact exists`, () => {
    seedArtifact(root)
    const warnings: string[] = []
    const result = runWasmFreshnessGuard({ root, rebuild: true, skipRebuild: true, log: () => undefined, warn: (message) => warnings.push(message) })
    expect(result.ok).toBe(true)
    expect(result.rebuilt).toBe(false)
    expect(warnings.join('\n')).toContain(SKIP_REBUILD_ENV)
  })

  it('does not rebuild for preview (rebuild: false) but still reports the stale state', () => {
    seedArtifact(root)
    seedSynced(root)
    writeFileSync(join(root, RUST_SOURCE_RELATIVE_DIR, 'src', 'lib.rs'), 'pub fn probe() -> u8 { 3 }\n')
    const logs: string[] = []
    const result = runWasmFreshnessGuard({ root, rebuild: false, log: (message) => logs.push(message), warn: () => undefined })
    expect(result.ok).toBe(true)
    expect(result.rebuilt).toBe(false)
    expect(result.state).toBe('sources-changed')
    expect(logs.join('\n')).toContain('preview does not rebuild')
  })

  it('writes a sync marker whose recorded source hash matches the sources it was built from', () => {
    seedArtifact(root)
    makeArtifactNewest(root)
    writeWasmSyncMarker(root)
    const marker = JSON.parse(readFileSync(join(root, WASM_SYNC_MARKER_RELATIVE_PATH), 'utf8')) as { sourcesSha256: string }
    expect(marker.sourcesSha256).toBe(inspectWasmArtifact(root).currentSourcesSha256)
    expect(inspectWasmArtifact(root).state).toBe('current')
  })

  it('is no longer "current" after the artifact bytes are replaced (truncated artifact is detectable)', () => {
    seedArtifact(root)
    seedSynced(root)
    expect(inspectWasmArtifact(root).state).toBe('current')
    seedArtifact(root, new Uint8Array([0x00, 0x61, 0x73, 0x6d]))
    makeArtifactNewest(root)
    // 源码没变、mtime 也没变旧，但产物内容变了 ⇒ 不能继续声称"与源码一致"。
    expect(inspectWasmArtifact(root).state).toBe('no-marker')
  })
})
