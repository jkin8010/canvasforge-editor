import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

import { beforeAll, describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../../src/core/index.js'
import { PROJECT_MEDIA_TYPE } from '../../../src/core/project-io/index.js'
import { buildPackRequest } from '../../../src/react/project/project-document.js'
import { createPackPlan } from '../../../src/react/project/project-stream.js'
import { isSafeOpfsProjectFileName } from '../../../playground/opfs-project.js'
import {
  initSync,
  pack_project,
  unpack_project,
} from '../../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'
import type { CanvasforgeWasmProjectIoModule } from '../../../experiments/rust-wasm-image-processor/src/project-io.js'

/**
 * `.mopng` 兼容性回归：文件扩展名、容器 manifest.format、媒体类型与 OPFS 文件名校验
 * 必须与既有 `.mopng` 工程一致（2026-12-01 兼容性口径）。
 *
 * 往返用例直接驱动真实 Rust/WASM 产物；产物缺失时按 `selection-wasm-parity` 的同一约定
 * 在 `beforeAll` 里用官方脚本重建一次，避免"静默跑旧 WASM"。
 */

const GENERATED_DIR = new URL('../../../experiments/rust-wasm-image-processor/generated/', import.meta.url)
const WASM_PATH = new URL('rust_wasm_processor_bg.wasm', GENERATED_DIR)
const BUILD_SCRIPT = new URL('../../../experiments/rust-wasm-image-processor/scripts/build-wasm.mjs', import.meta.url)
const FIXTURE = new URL('../../fixtures/shape-text-group.mopng', import.meta.url)

let io: CanvasforgeWasmProjectIoModule

function createDocument() {
  return createEmptyDocument({ id: 'doc', name: 'Doc', width: 4, height: 4, background: '#fff' })
}

beforeAll(() => {
  if (!existsSync(WASM_PATH)) {
    const result = spawnSync(process.execPath, [BUILD_SCRIPT.pathname], {
      cwd: new URL('../../../experiments/rust-wasm-image-processor/', import.meta.url).pathname,
      encoding: 'utf8',
      timeout: 300_000,
    })
    if (result.status !== 0) {
      throw new Error(
        'Rust/WASM artifact is missing and could not be built. Run '
        + `\`node ${BUILD_SCRIPT.pathname}\` first.\n${result.stderr ?? ''}`,
      )
    }
  }
  initSync({ module: readFileSync(WASM_PATH) })
  io = { pack_project, unpack_project }
})

describe('.mopng project container contract', () => {
  it('packs manifest.format = mopng and declares the mopng media type', () => {
    expect(PROJECT_MEDIA_TYPE).toBe('application/x-mopng')

    const document = createDocument()
    const built = buildPackRequest(document, undefined, undefined, new Date('2026-12-01T00:00:00Z'))
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.request.manifest?.format).toBe('mopng')
    expect(JSON.stringify(built.request.manifest)).toContain('"format":"mopng"')

    const plan = createPackPlan(document, undefined, undefined, new Date('2026-12-01T00:00:00Z'))
    expect(plan.manifest.format).toBe('mopng')
  })

  it('round-trips pack → unpack through the Rust/WASM codec', () => {
    const document = createDocument()
    const built = buildPackRequest(document, undefined, undefined, new Date('2026-12-01T00:00:00Z'))
    expect(built.ok).toBe(true)
    if (!built.ok) return

    const bytes = io.pack_project!(JSON.stringify(built.request))
    expect(bytes.byteLength).toBeGreaterThan(0)
    // ZIP 本地文件头，容器格式本身不变，只有 format 标识回退。
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04])

    const unpacked = JSON.parse(io.unpack_project!(bytes)) as {
      ok: boolean
      manifest?: { format?: string }
      document?: { id?: string }
    }
    expect(unpacked.ok).toBe(true)
    expect(unpacked.manifest?.format).toBe('mopng')
    expect(unpacked.document?.id).toBe('doc')
  })

  it('opens the checked-in .mopng fixture without migration', () => {
    const unpacked = JSON.parse(io.unpack_project!(readFileSync(FIXTURE))) as {
      ok: boolean
      manifest?: { format?: string, containerVersion?: number }
      migrations?: unknown[]
      diagnostics?: unknown[]
    }
    expect(unpacked.ok).toBe(true)
    expect(unpacked.manifest?.format).toBe('mopng')
    expect(unpacked.manifest?.containerVersion).toBe(1)
    expect(unpacked.migrations).toEqual([])
    expect(unpacked.diagnostics).toEqual([])
  })

  it('accepts .mopng file names and rejects traversal', () => {
    expect(isSafeOpfsProjectFileName('doc.mopng')).toBe(true)
    expect(isSafeOpfsProjectFileName('a-b_c.1.mopng')).toBe(true)
    expect(isSafeOpfsProjectFileName('../evil.mopng')).toBe(false)
    expect(isSafeOpfsProjectFileName('/abs.mopng')).toBe(false)
    expect(isSafeOpfsProjectFileName('dir/doc.mopng')).toBe(false)
    expect(isSafeOpfsProjectFileName('doc.png')).toBe(false)
  })
})