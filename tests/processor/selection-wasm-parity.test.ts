import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  applySelectionRefinement,
  combineSelectionCoverage,
  contractSelectionCoverage,
  createSelectionRaster,
  expandSelectionCoverage,
  featherSelectionCoverage,
  type SelectionOperation,
  type SelectionRaster,
} from '../../src/core/selection/index.js'
import { WasmFacade, initSync } from '../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'
import { decodeCoveragePng, encodeCoveragePng, type DecodedPng } from './png-codec.js'

/**
 * CUT-01B：TS 契约 ↔ Rust/WASM 逐值对拍。
 *
 * 同一组覆盖度向量分别交给：
 *  - TS 契约纯函数（`src/core/selection/**`，已冻结）；
 *  - Rust/WASM Facade（`process_image` / `process_mask` 的新 kind）。
 * 断言输出**逐值相等**（不是"看起来接近"），并额外断言 WASM 输出恒为不透明灰度。
 *
 * 依赖 gitignored 的 `generated/` 构建产物：缺失时先在 beforeAll 里用官方脚本重建一次
 *（与 playground 的 wasm-artifact-guard 同一构建入口），避免"静默跑旧 WASM"。
 */

const GENERATED_DIR = new URL('../../experiments/rust-wasm-image-processor/generated/', import.meta.url)
const WASM_PATH = new URL('rust_wasm_processor_bg.wasm', GENERATED_DIR)
const BUILD_SCRIPT = new URL('../../experiments/rust-wasm-image-processor/scripts/build-wasm.mjs', import.meta.url)

let facade: WasmFacade

beforeAll(() => {
  if (!existsSync(WASM_PATH)) {
    const result = spawnSync(process.execPath, [BUILD_SCRIPT.pathname], {
      cwd: new URL('../../experiments/rust-wasm-image-processor/', import.meta.url).pathname,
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
  facade = new WasmFacade()
  facade.init()
})

// ---------------------------------------------------------------------------
// 最小 PNG codec（只覆盖 8-bit 非隔行；Rust 输出恒为 RGBA8，本测试输入也编成 RGBA8）。
// 这样根 vitest 能直接驱动真实 WASM 产物，不引入额外依赖。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// WASM 调用助手
// ---------------------------------------------------------------------------

function toRaster(width: number, height: number, coverage: readonly number[]): SelectionRaster {
  return createSelectionRaster(width, height, coverage)
}

function combineWithWasm(
  base: SelectionRaster,
  other: SelectionRaster,
  operation: 'replace' | 'add' | 'subtract' | 'intersect',
): DecodedPng {
  const output = facade.process_mask(
    'selection.png',
    encodeCoveragePng(base.width, base.height, [...base.coverage]),
    encodeCoveragePng(other.width, other.height, [...other.coverage]),
    JSON.stringify({ kind: 'selection-combine', operation }),
  )
  return decodeCoveragePng(output)
}

function morphologyWithWasm(raster: SelectionRaster, mode: 'expand' | 'contract', radiusPx: number): DecodedPng {
  const output = facade.process_image(
    'selection.png',
    encodeCoveragePng(raster.width, raster.height, [...raster.coverage]),
    JSON.stringify({ kind: 'selection-morphology', mode, radiusPx }),
  )
  return decodeCoveragePng(output)
}

function featherWithWasm(raster: SelectionRaster, radiusPx: number): DecodedPng {
  const output = facade.process_image(
    'selection.png',
    encodeCoveragePng(raster.width, raster.height, [...raster.coverage]),
    JSON.stringify({ kind: 'selection-feather', radiusPx }),
  )
  return decodeCoveragePng(output)
}

function refineWithWasm(raster: SelectionRaster, expandPx: number, featherPx: number): DecodedPng {
  const output = facade.process_image(
    'selection.png',
    encodeCoveragePng(raster.width, raster.height, [...raster.coverage]),
    JSON.stringify({ kind: 'selection-refine', expandPx, featherPx }),
  )
  return decodeCoveragePng(output)
}

function expectOpaqueGray(decoded: DecodedPng): void {
  expect(decoded.opaque, 'WASM 输出必须全不透明（alpha=255）').toBe(true)
  expect(decoded.gray, 'WASM 输出必须是灰度（RGB 相等）').toBe(true)
}

function expectParity(decoded: DecodedPng, expected: SelectionRaster): void {
  expectOpaqueGray(decoded)
  expect({ width: decoded.width, height: decoded.height }).toEqual({ width: expected.width, height: expected.height })
  expect(decoded.coverage, 'TS 契约与 Rust/WASM 必须逐值相等').toEqual([...expected.coverage])
}

/** 确定性 LCG（不依赖 Math.random，失败可复现）。 */
function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function randomRaster(random: () => number, width: number, height: number): SelectionRaster {
  const coverage = Array.from({ length: width * height }, () => Math.floor(random() * 256))
  return toRaster(width, height, coverage)
}

// ---------------------------------------------------------------------------
// 对拍
// ---------------------------------------------------------------------------

describe('selection combine: TS contract parity with Rust/WASM', () => {
  const base = toRaster(4, 1, [0, 64, 200, 255])
  const other = toRaster(4, 1, [255, 0, 100, 255])
  const operations: readonly SelectionOperation[] = ['replace', 'add', 'intersect', 'subtract']

  it.each(operations)('matches the frozen golden table for %s', (operation) => {
    const expected = toRaster(4, 1, [...base.coverage].map((value, index) =>
      combineSelectionCoverage(operation, value, other.coverage[index]!)))
    expectParity(combineWithWasm(base, other, operation), expected)
  })

  it('keeps a soft edge idempotent when added twice (add = max)', () => {
    const soft = toRaster(1, 1, [128])
    const decoded = combineWithWasm(soft, soft, 'add')
    expect(decoded.coverage).toEqual([128])
    expect(decoded.coverage).not.toEqual([255])
  })

  it('matches the TS contract for deterministic pseudo-random rasters', () => {
    const random = createRandom(0xc07e)
    for (let sample = 0; sample < 4; sample += 1) {
      const left = randomRaster(random, 6, 5)
      const right = randomRaster(random, 6, 5)
      for (const operation of operations) {
        const expected = toRaster(6, 5, [...left.coverage].map((value, index) =>
          combineSelectionCoverage(operation, value, right.coverage[index]!)))
        expectParity(combineWithWasm(left, right, operation), expected)
      }
    }
  })
})

describe('selection morphology: TS contract parity with Rust/WASM', () => {
  function centerRaster(size: number): SelectionRaster {
    const coverage = new Array<number>(size * size).fill(0)
    coverage[Math.floor(size / 2) * size + Math.floor(size / 2)] = 255
    return toRaster(size, size, coverage)
  }

  it('matches expand (euclidean disc) radii 1 and 2', () => {
    const base = centerRaster(5)
    expectParity(morphologyWithWasm(base, 'expand', 1), expandSelectionCoverage(base, 1))
    expectParity(morphologyWithWasm(base, 'expand', 2), expandSelectionCoverage(base, 2))
  })

  it('matches contract on a solid raster (outside counts as 0)', () => {
    const solid = toRaster(5, 5, new Array<number>(25).fill(255))
    expectParity(morphologyWithWasm(solid, 'contract', 1), contractSelectionCoverage(solid, 1))
  })

  it('rounds fractional radii and clamps oversized ones like the contract', () => {
    const base = centerRaster(7)
    expectParity(morphologyWithWasm(base, 'expand', 1.6), expandSelectionCoverage(base, 2))
    expectParity(morphologyWithWasm(base, 'expand', 10_000), expandSelectionCoverage(base, 64))
    expectParity(morphologyWithWasm(toRaster(3, 3, [0, 0, 0, 0, 255, 0, 0, 0, 0]), 'expand', 10_000),
      expandSelectionCoverage(toRaster(3, 3, [0, 0, 0, 0, 255, 0, 0, 0, 0]), 64))
  })

  it('matches the contract for pseudo-random rasters', () => {
    const random = createRandom(0x3a9e)
    for (let sample = 0; sample < 3; sample += 1) {
      const base = randomRaster(random, 5, 5)
      expectParity(morphologyWithWasm(base, 'expand', 1), expandSelectionCoverage(base, 1))
      expectParity(morphologyWithWasm(base, 'contract', 2), contractSelectionCoverage(base, 2))
    }
  })
})

describe('selection feather: TS contract parity with Rust/WASM', () => {
  it('matches the deterministic 3-tap golden', () => {
    const edge = toRaster(4, 1, [255, 255, 0, 0])
    expectParity(featherWithWasm(edge, 1), featherSelectionCoverage(edge, 1))
  })

  it('leaves uniform regions untouched (edge clamp keeps them solid)', () => {
    const solid = toRaster(5, 3, new Array<number>(15).fill(255))
    expectParity(featherWithWasm(solid, 2), featherSelectionCoverage(solid, 2))
    const empty = toRaster(5, 3, new Array<number>(15).fill(0))
    expectParity(featherWithWasm(empty, 2), featherSelectionCoverage(empty, 2))
  })

  it('treats negative/zero radius as identity and clamps the max radius', () => {
    const edge = toRaster(4, 1, [255, 255, 0, 0])
    expectParity(featherWithWasm(edge, -3), featherSelectionCoverage(edge, 0))
    expectParity(featherWithWasm(edge, 10_000), featherSelectionCoverage(edge, 64))
  })

  it('matches the contract for pseudo-random rasters', () => {
    const random = createRandom(0x5eed)
    for (let sample = 0; sample < 3; sample += 1) {
      const base = randomRaster(random, 6, 4)
      expectParity(featherWithWasm(base, 1), featherSelectionCoverage(base, 1))
      expectParity(featherWithWasm(base, 2), featherSelectionCoverage(base, 2))
    }
  })
})

describe('selection refine (morphology then feather): TS contract parity with Rust/WASM', () => {
  function centerRaster(size: number): SelectionRaster {
    const coverage = new Array<number>(size * size).fill(0)
    coverage[Math.floor(size / 2) * size + Math.floor(size / 2)] = 255
    return toRaster(size, size, coverage)
  }

  it('matches the frozen golden pipeline', () => {
    const base = centerRaster(7)
    expectParity(refineWithWasm(base, 1, 1), applySelectionRefinement(base, { expandPx: 1, featherPx: 1 }))
    expectParity(refineWithWasm(base, -1, 1), applySelectionRefinement(base, { expandPx: -1, featherPx: 1 }))
    expectParity(refineWithWasm(base, 0, 2), applySelectionRefinement(base, { expandPx: 0, featherPx: 2 }))
  })

  it('clamps and rounds parameters exactly like the contract', () => {
    const solid = toRaster(5, 5, new Array<number>(25).fill(255))
    expectParity(refineWithWasm(solid, 1.6, 1.4), applySelectionRefinement(solid, { expandPx: 2, featherPx: 1 }))
    expectParity(refineWithWasm(solid, 10_000, 10_000), applySelectionRefinement(solid, { expandPx: 1000, featherPx: 1000 }))
  })

  it('matches the contract for pseudo-random rasters', () => {
    const random = createRandom(0xbeef)
    for (let sample = 0; sample < 3; sample += 1) {
      const base = randomRaster(random, 6, 5)
      expectParity(refineWithWasm(base, 1, 1), applySelectionRefinement(base, { expandPx: 1, featherPx: 1 }))
      expectParity(refineWithWasm(base, -2, 1), applySelectionRefinement(base, { expandPx: -2, featherPx: 1 }))
    }
  })
})

describe('selection refine: signed half-pixel rounding parity (P2)', () => {
  /**
   * P2 冻结口径：**先对绝对值四舍五入，再恢复符号**（half away from zero）。
   * 例：-1.5 → -2、-0.5 → -1、1.5 → 2、-63.5 → -64、-64.5 → clamp -64、-0.4 → 0。
   * 断言的是**最终覆盖度**（不是半径字符串），且 JS 契约函数与 WASM 必须逐值一致。
   */
  const solid = (): SelectionRaster => toRaster(9, 9, new Array<number>(81).fill(255))

  it.each([
    { expandPx: -0.4, expected: 'identity' as const },
    { expandPx: 0.4, expected: 'identity' as const },
    { expandPx: -0.5, expected: 'contract-1' as const },
    { expandPx: 0.5, expected: 'expand-1' as const },
    { expandPx: -1.5, expected: 'contract-2' as const },
    { expandPx: 1.5, expected: 'expand-2' as const },
    { expandPx: -2.5, expected: 'contract-3' as const },
    { expandPx: 2.5, expected: 'expand-3' as const },
    { expandPx: -63.5, expected: 'contract-64' as const },
    { expandPx: 63.5, expected: 'expand-64' as const },
    { expandPx: -64.5, expected: 'contract-64' as const },
    { expandPx: 64.5, expected: 'expand-64' as const },
  ])('rounds expandPx=$expandPx as $expected in both JS and WASM', ({ expandPx, expected }) => {
    const base = solid()
    const expectedRaster = expected === 'identity'
      ? base
      : expected.startsWith('contract')
        ? contractSelectionCoverage(base, Number(expected.split('-')[1]))
        : expandSelectionCoverage(base, Number(expected.split('-')[1]))
    // 1) JS 契约函数必须按冻结口径取整（先 |x| 四舍五入，再恢复符号）。
    const jsResult = applySelectionRefinement(base, { expandPx, featherPx: 0 })
    expect({ width: jsResult.width, height: jsResult.height }).toEqual({ width: expectedRaster.width, height: expectedRaster.height })
    expect([...jsResult.coverage], `JS 取整必须给出 ${expected}`).toEqual([...expectedRaster.coverage])
    // 2) WASM 必须与 JS 逐值一致。
    expectParity(refineWithWasm(base, expandPx, 0), expectedRaster)
    expectParity(refineWithWasm(base, expandPx, 0), applySelectionRefinement(base, { expandPx, featherPx: 0 }))
  })
})

describe('selection morphology/feather: large-radius correctness parity', () => {
  function patternedRaster(width: number, height: number, seed: number): SelectionRaster {
    const random = createRandom(seed)
    const coverage = Array.from({ length: width * height }, (_, index) => {
      const x = index % width
      const y = Math.floor(index / width)
      return Math.round(((x * 7 + y * 13) % 32) * 8 * random())
    })
    return toRaster(width, height, coverage)
  }

  it.each([32, 64])('matches expand/contract at large radius r=%i', (radius) => {
    const base = patternedRaster(20, 16, 0x1a2b)
    expectParity(morphologyWithWasm(base, 'expand', radius), expandSelectionCoverage(base, radius))
    expectParity(morphologyWithWasm(base, 'contract', radius), contractSelectionCoverage(base, radius))
  })

  it.each([32, 64])('matches feather at large radius r=%i', (radius) => {
    const base = patternedRaster(20, 16, 0x3c4d)
    expectParity(featherWithWasm(base, radius), featherSelectionCoverage(base, radius))
    const solid = toRaster(9, 9, new Array<number>(81).fill(255))
    expectParity(featherWithWasm(solid, radius), featherSelectionCoverage(solid, radius))
  })

  it('matches the composite refine pipeline at large radius', () => {
    const base = patternedRaster(18, 14, 0x5e6f)
    expectParity(refineWithWasm(base, -32, 8), applySelectionRefinement(base, { expandPx: -32, featherPx: 8 }))
    expectParity(refineWithWasm(base, 64, 16), applySelectionRefinement(base, { expandPx: 64, featherPx: 16 }))
  })
})
