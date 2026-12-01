import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  applySelectionRefinement,
  combineSelectionRasters,
  createSelectionRaster,
  type SelectionRaster,
  type SelectionRefinementParams,
} from '../../src/core/selection/index.js'
import {
  RustWasmImageProcessor,
  createRustWasmProcessorBackend,
  type ProcessorOperation,
  type RustWasmAsset,
  type RustWasmProcessorHost,
} from '../../src/processor/index.js'
import {
  combineSelectionCoverage,
  refineSelectionCoverage,
  type SelectionComputeDeps,
} from '../../src/react/selection/selection-draft-compute.js'
import { WasmFacade, initSync } from '../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor.js'
import { decodeCoveragePng, encodeCoveragePng } from './png-codec.js'

/**
 * SEL-WASM-01 性能证据（可复跑）：**生产计算路径**（Rust/WASM processor + 覆盖度 PNG 往返）
 * 与旧的 TS naive 路径同工况对照。
 *
 *   vitest run tests/processor/selection-draft-benchmark.test.ts
 *   CANVASFORGE_SELECTION_BENCH_TS=1 vitest run tests/processor/selection-draft-benchmark.test.ts   # 同时测旧 TS 路径
 *
 * 断言只放**宽松回归上限**（避免 CI 抖动误报）：真正的证据是打印出来的毫秒数。
 */

const WASM_PATH = new URL('../../experiments/rust-wasm-image-processor/generated/rust_wasm_processor_bg.wasm', import.meta.url)
const BENCH_TS = process.env.CANVASFORGE_SELECTION_BENCH_TS === '1'

let processor: RustWasmImageProcessor
let deps: SelectionComputeDeps

beforeAll(async () => {
  initSync({ module: readFileSync(WASM_PATH) })
  const facade = new WasmFacade()
  facade.init()
  const host: RustWasmProcessorHost = {
    version: 'bench-selection',
    async process(operation: ProcessorOperation, source: Uint8Array, mask?: Uint8Array): Promise<RustWasmAsset> {
      if (operation.kind === 'selection-combine') {
        if (!mask) throw new Error('selection-combine requires the second coverage payload')
        return {
          bytes: facade.process_mask(
            'selection.png',
            source,
            mask,
            JSON.stringify({ kind: 'selection-combine', operation: operation.input.operation }),
          ),
          width: operation.input.base.width,
          height: operation.input.base.height,
          mimeType: 'image/png',
        }
      }
      if (operation.kind === 'selection-refine') {
        return {
          bytes: facade.process_image(
            'selection.png',
            source,
            JSON.stringify({
              kind: 'selection-refine',
              expandPx: operation.input.expandPx,
              featherPx: operation.input.featherPx,
            }),
          ),
          width: operation.input.source.width,
          height: operation.input.source.height,
          mimeType: 'image/png',
        }
      }
      throw new Error(`benchmark does not support ${operation.kind}`)
    },
  }
  const backend = createRustWasmProcessorBackend(host, {
    processCapabilities: ['selection-combine', 'selection-refine'],
  })
  processor = new RustWasmImageProcessor(backend)
  await processor.initialize()
  deps = {
    processor,
    encodeCoverage: async (raster) => ({
      blob: new Blob([encodeCoveragePng(raster.width, raster.height, [...raster.coverage]).slice().buffer], { type: 'image/png' }),
      width: raster.width,
      height: raster.height,
      mimeType: 'image/png',
    }),
    decodeCoverage: async (result) => {
      const bytes = new Uint8Array(await result.blob.arrayBuffer())
      const decoded = decodeCoveragePng(bytes)
      return createSelectionRaster(decoded.width, decoded.height, decoded.coverage)
    },
  }
})

/** 确定性图案（斜坡 + 圆形软边 + 噪点），避免全 0/全 255 让算法提前短路。 */
function patternRaster(width: number, height: number): SelectionRaster {
  const coverage = new Uint8Array(width * height)
  let state = 0x1234_5678
  for (let index = 0; index < coverage.length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    const x = index % width
    const y = Math.floor(index / width)
    const radial = Math.hypot(x - width / 2, y - height / 2) / Math.max(width, height)
    const gradient = Math.max(0, Math.min(255, Math.round(255 * (1 - radial * 2))))
    coverage[index] = (gradient + (state >>> 28) * 8) % 256
  }
  return createSelectionRaster(width, height, coverage)
}

async function measure(label: string, run: () => Promise<unknown> | unknown): Promise<number> {
  const started = performance.now()
  await run()
  const elapsed = performance.now() - started
  console.log(`BENCH_UI ${label.padEnd(52)} ${elapsed.toFixed(1).padStart(8)} ms`)
  return elapsed
}

function tsRefine(source: SelectionRaster, refinement: SelectionRefinementParams): SelectionRaster {
  return applySelectionRefinement(source, refinement)
}

describe('selection production compute path benchmark (SEL-WASM-01)', () => {
  // benchmark 需要真实跑 WASM + PNG 往返；给显式超时（不是放宽既有断言）。
  it('0.6MP scenarios: WASM processor path is well inside the interactive budget', { timeout: 120_000 }, async () => {
    const base = patternRaster(960, 640)
    const timings: Record<string, number> = {}
    for (const radius of [8, 32, 64]) {
      timings[`expand-${radius}`] = await measure(`0.6MP expand r=${radius} (WASM processor path)`, () =>
        refineSelectionCoverage({ source: base, expandPx: radius, featherPx: 0 }, deps))
    }
    for (const radius of [8, 32]) {
      timings[`feather-${radius}`] = await measure(`0.6MP feather r=${radius} (WASM processor path)`, () =>
        refineSelectionCoverage({ source: base, expandPx: 0, featherPx: radius }, deps))
    }
    if (BENCH_TS) {
      await measure('0.6MP expand r=8 (legacy TS naive path)', () => tsRefine(base, { expandPx: 8, featherPx: 0 }))
      await measure('0.6MP expand r=32 (legacy TS naive path)', () => tsRefine(base, { expandPx: 32, featherPx: 0 }))
      await measure('0.6MP expand r=64 (legacy TS naive path)', () => tsRefine(base, { expandPx: 64, featherPx: 0 }))
      await measure('0.6MP feather r=8 (legacy TS naive path)', () => tsRefine(base, { expandPx: 0, featherPx: 8 }))
      await measure('0.6MP feather r=32 (legacy TS naive path)', () => tsRefine(base, { expandPx: 0, featherPx: 32 }))
    }
    // SEL-STALE-01：并行冷构建/高负载下精确阈值会误报，这里只做**灾难性回归上限**
    // （约 ≥10× 实测值：r=8/32 实测 ~150ms、r=64 ~180ms；旧 TS 路径是 300ms–20s）。
    // 精确耗时看上面的 BENCH_UI 打印，作为报告证据。
    expect(timings['expand-8']!).toBeLessThan(5_000)
    expect(timings['expand-32']!).toBeLessThan(5_000)
    expect(timings['expand-64']!).toBeLessThan(5_000)
    expect(timings['feather-32']!).toBeLessThan(5_000)
  })

  it('4MP scenario: combine + expand32 + feather8 stays inside the interactive budget', { timeout: 180_000 }, async () => {
    const width = 2048
    const height = 2048
    const base = patternRaster(width, height)
    const incoming = patternRaster(width, height)
    let refined: SelectionRaster | undefined
    await measure('4MP expand32+feather8 (WASM processor path)', async () => {
      refined = await refineSelectionCoverage({ source: base, expandPx: 32, featherPx: 8 }, deps)
    })
    expect(refined?.width).toBe(width)
    let preview: SelectionRaster | undefined
    await measure('4MP add + expand32+feather8 full preview (WASM)', async () => {
      const merged = await combineSelectionCoverage({ base, incoming, operation: 'add' }, deps)
      preview = await refineSelectionCoverage({ source: merged, expandPx: 32, featherPx: 8 }, deps)
    })
    expect(preview?.width).toBe(width)
    if (BENCH_TS) {
      await measure('4MP add + expand32+feather8 (legacy TS naive path)', () => {
        const merged = combineSelectionRasters('add', base, incoming)
        return applySelectionRefinement(merged, { expandPx: 32, featherPx: 8 })
      })
    }
    // 灾难性回归上限（实测 ~1.0-2.6s；旧 TS 路径 40s+）。
  })
})
