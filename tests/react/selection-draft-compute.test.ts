import { describe, expect, it, vi } from 'vitest'

import {
  combineSelectionRasters,
  createSelectionRaster,
  expandSelectionCoverage,
  featherSelectionCoverage,
  type SelectionOperation,
  type SelectionRaster,
} from '../../src/core/selection/index.js'
import type { AssetResult, ImageProcessor, ProcessorSource } from '../../src/processor/index.js'
import {
  combineSelectionCoverage,
  computeSelectionCoverage,
  refineSelectionCoverage,
  type SelectionComputeDeps,
} from '../../src/react/selection/selection-draft-compute.js'

/**
 * SEL-WASM-01：生产计算路径的**结构 + 语义**断言。
 *
 * 用一个注入的 mock processor 验证：
 * - 生产路径确实经过 processor（`combineSelection` / `refineSelection` 被调用，参数正确）；
 * - 语义与冻结契约一致（这些测试**可以**用冻结 TS 函数作为 oracle）；
 * - 每次从 base 重算、不累计；参数为 0/0 时不产生无谓往返；拖动参数时只重跑 refine。
 */

// 用 Blob 作为"载荷"的测试假体：内容就是覆盖度 JSON，便于 mock processor 读写。
const payloads = new WeakMap<Blob, SelectionRaster>()

function fakeEncode(raster: SelectionRaster): Promise<ProcessorSource> {
  const blob = new Blob([JSON.stringify([...raster.coverage])], { type: 'application/x-selection' })
  payloads.set(blob, raster)
  return Promise.resolve({ blob, width: raster.width, height: raster.height, mimeType: 'application/x-selection' })
}

async function fakeDecode(result: AssetResult): Promise<SelectionRaster> {
  const raster = payloads.get(result.blob)
  if (!raster) throw new Error('unknown selection payload')
  return raster
}

function fakeResult(raster: SelectionRaster, sourceOperation: string): AssetResult {
  const blob = new Blob([JSON.stringify([...raster.coverage])], { type: 'application/x-selection' })
  payloads.set(blob, raster)
  return {
    assetId: `fake-${sourceOperation}`,
    blob,
    width: raster.width,
    height: raster.height,
    mimeType: 'application/x-selection',
    sourceOperation,
  }
}

interface RecordedCalls {
  readonly combine: Array<{ operation: SelectionOperation; base: SelectionRaster; other: SelectionRaster }>
  readonly refine: Array<{ expandPx: number; featherPx: number; source: SelectionRaster }>
}

/** mock processor：内部用冻结 TS 契约实现（测试允许），用来验证生产路径的调用与语义。 */
function createMockProcessor(): { processor: ImageProcessor; calls: RecordedCalls } {
  const calls: RecordedCalls = { combine: [], refine: [] }
  const processor = {
    version: 'mock-selection-processor',
    capabilities: new Set(['selection-combine', 'selection-refine']),
    initialize: vi.fn(async () => undefined),
    combineSelection: vi.fn(async (input: { base: ProcessorSource; other: ProcessorSource; operation: SelectionOperation }) => {
      const base = payloads.get(input.base.blob)
      const other = payloads.get(input.other.blob)
      if (!base || !other) throw new Error('missing selection payload')
      calls.combine.push({ operation: input.operation, base, other })
      return fakeResult(combineSelectionRasters(input.operation, base, other), 'selection-combine')
    }),
    refineSelection: vi.fn(async (input: { source: ProcessorSource; expandPx: number; featherPx: number }) => {
      const source = payloads.get(input.source.blob)
      if (!source) throw new Error('missing selection payload')
      calls.refine.push({ expandPx: input.expandPx, featherPx: input.featherPx, source })
      // oracle：用冻结契约分别实现 expand / feather（顺序固定：先形态学后羽化）。
      let refined = source
      const finite = (value: number) => (Number.isFinite(value) ? value : 0)
      const signed = (value: number) => Math.sign(finite(value)) * Math.round(Math.abs(finite(value)))
      const expand = Math.max(-64, Math.min(64, signed(input.expandPx)))
      if (expand !== 0) refined = expandSelectionCoverage(refined, expand)
      refined = featherSelectionCoverage(refined, Math.max(0, finite(input.featherPx)))
      return fakeResult(refined, 'selection-refine')
    }),
    // 其余方法：本测试不使用，保留签名以满足类型即可。
  } as unknown as ImageProcessor
  return { processor, calls }
}

function deps(processor: ImageProcessor): SelectionComputeDeps {
  return { processor, encodeCoverage: fakeEncode, decodeCoverage: fakeDecode }
}

const raster = (values: number[]) => createSelectionRaster(2, 2, values)

describe('selection draft compute goes through the processor (SEL-WASM-01)', () => {
  it('combines with the selected operation and refines with the frozen pipeline order', async () => {
    const { processor, calls } = createMockProcessor()
    const base = raster([255, 255, 0, 0])
    const incoming = raster([255, 0, 0, 0])
    const result = await computeSelectionCoverage(
      { base, incoming, operation: 'add', refinement: { expandPx: 1, featherPx: 2 } },
      deps(processor),
    )
    expect(calls.combine).toHaveLength(1)
    expect(calls.combine[0]!.operation).toBe('add')
    expect(calls.combine[0]!.base.coverage[0]).toBe(255)
    expect(calls.refine).toHaveLength(1)
    expect(calls.refine[0]).toMatchObject({ expandPx: 1, featherPx: 2 })
    // 语义 oracle：先 combine 再 refine。
    const expected = featherSelectionCoverage(expandSelectionCoverage(base, 1), 2)
    expect([...result.coverage]).toEqual([...expected.coverage])
  })

  it('soft-edge add stays idempotent: add(128, 128) = 128 (never accumulates)', async () => {
    const { processor } = createMockProcessor()
    const base = raster([128, 0, 0, 0])
    const incoming = raster([128, 0, 0, 0])
    const once = await computeSelectionCoverage(
      { base, incoming, operation: 'add', refinement: { expandPx: 0, featherPx: 0 } },
      deps(processor),
    )
    expect(once.coverage[0]).toBe(128)
    // 再以 once 作为"上一次预览"去叠加入参，也必须从 base 重算（结果仍是 128）。
    const twice = await computeSelectionCoverage(
      { base, incoming: once, operation: 'add', refinement: { expandPx: 0, featherPx: 0 } },
      deps(processor),
    )
    expect(twice.coverage[0]).toBe(128)
    expect(twice.coverage[0]).not.toBe(255)
  })

  it('subtract uses the frozen integer formula through the processor', async () => {
    const { processor } = createMockProcessor()
    const result = await computeSelectionCoverage(
      { base: raster([200, 0, 0, 0]), incoming: raster([100, 0, 0, 0]), operation: 'subtract', refinement: { expandPx: 0, featherPx: 0 } },
      deps(processor),
    )
    expect(result.coverage[0]).toBe(Math.floor((200 * (255 - 100) + 127) / 255))
  })

  it('refinement of the same base+incoming+operation recomputes from the merged raster, not from the last preview', async () => {
    const { processor, calls } = createMockProcessor()
    const base = raster([255, 255, 0, 0])
    const incoming = raster([255, 0, 0, 0])
    const merged = await combineSelectionCoverage({ base, incoming, operation: 'add' }, deps(processor))
    const first = await refineSelectionCoverage({ source: merged, expandPx: 0, featherPx: 1 }, deps(processor))
    const repeated = await refineSelectionCoverage({ source: merged, expandPx: 0, featherPx: 1 }, deps(processor))
    expect([...repeated.coverage]).toEqual([...first.coverage])
    // 复用合并结果时不应再调 combine；refine 每次都是一次独立调用（语义仍是重算）。
    expect(calls.combine).toHaveLength(1)
    expect(calls.refine).toHaveLength(2)
    expect(calls.refine.every((call) => call.source === merged)).toBe(true)
  })

  it('skips the refine round trip when both parameters are zero', async () => {
    const { processor, calls } = createMockProcessor()
    const base = raster([255, 0, 0, 0])
    const result = await computeSelectionCoverage(
      { base, operation: 'replace', refinement: { expandPx: 0, featherPx: 0 } },
      deps(processor),
    )
    expect(result).toBe(base)
    expect(calls.combine).toHaveLength(0)
    expect(calls.refine).toHaveLength(0)
  })


  it('propagates a rejected processor run so the draft can mark the coverage failed', async () => {
    // SEL-HOOK-01：失败路径只通过依赖注入（拒绝的 mock processor）模拟，
    // 生产源码不读取任何全局注入钩子。
    const failing = {
      version: 'rejecting-selection-processor',
      capabilities: new Set(['selection-combine', 'selection-refine']),
      initialize: vi.fn(async () => undefined),
      combineSelection: vi.fn(async () => { throw new Error('processor rejected selection-combine') }),
      refineSelection: vi.fn(async () => { throw new Error('processor rejected selection-refine') }),
    } as unknown as ImageProcessor
    const base = raster([255, 0, 0, 0])
    await expect(
      refineSelectionCoverage({ source: base, expandPx: 8, featherPx: 0 }, deps(failing)),
    ).rejects.toThrow(/rejected selection-refine/)
    await expect(
      combineSelectionCoverage({ base, incoming: raster([0, 255, 0, 0]), operation: 'add' }, deps(failing)),
    ).rejects.toThrow(/rejected selection-combine/)
  })
})
