import { describe, expect, it, vi } from 'vitest'

import {
  ImageProcessorError,
  RustWasmImageProcessor,
  type AssetResult,
  type ProcessorCapability,
  type ProcessorOperation,
  type ProcessorSource,
  type RustWasmProcessorBackend,
} from '../../src/processor/index.js'
import {
  MASK_FILTER_MAX_AMOUNT,
  MASK_FILTER_MAX_RADIUS_PX,
  normalizeMaskFilterAmount,
  normalizeMaskFilterRadius,
} from '../../src/processor/mask-filter-parameters.js'
import {
  MaskFilterController,
  hasMaskFilterCapability,
  runMaskFilterApply,
} from '../../src/react/plugins/builtin/mask-filter.js'

/** CUT-07-MASKFILTER-01：TS 侧参数契约 / capability 拒绝 / 每次预览基于原图。 */

const source: ProcessorSource = {
  assetId: 'mask',
  blob: new Blob(['original-mask'], { type: 'image/png' }),
  width: 8,
  height: 8,
  mimeType: 'image/png',
}

function createBackend(capabilities: ProcessorCapability[] = ['mask-blur', 'mask-sharpen', 'export']): RustWasmProcessorBackend {
  const result: AssetResult = {
    assetId: 'filtered',
    blob: new Blob(['filtered-mask'], { type: 'image/png' }),
    width: 8,
    height: 8,
    mimeType: 'image/png',
  }
  return {
    version: 'test-backend',
    capabilities: new Set(capabilities),
    initialize: vi.fn(),
    process: vi.fn(async (_operation: ProcessorOperation) => result),
    export: vi.fn(async () => result.blob),
    dispose: vi.fn(),
  }
}

describe('mask filter parameters', () => {
  it('clamps radius to 0..64 and amount to 0..3 like the Rust contract', () => {
    expect(MASK_FILTER_MAX_RADIUS_PX).toBe(64)
    expect(MASK_FILTER_MAX_AMOUNT).toBe(3)
    expect(normalizeMaskFilterRadius(8.4)).toBe(8)
    expect(normalizeMaskFilterRadius(-5)).toBe(0)
    expect(normalizeMaskFilterRadius(500)).toBe(64)
    expect(normalizeMaskFilterRadius(Number.NaN)).toBe(0)
    expect(normalizeMaskFilterAmount(1.5)).toBe(1.5)
    expect(normalizeMaskFilterAmount(-1)).toBe(0)
    expect(normalizeMaskFilterAmount(99)).toBe(3)
    expect(normalizeMaskFilterAmount(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('ImageProcessor mask filter integration', () => {
  it('clamps parameters and sends the additive mask-filter operations', async () => {
    const backend = createBackend()
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    await processor.blurMask!({ source, radiusPx: 500 })
    expect(backend.process).toHaveBeenLastCalledWith({ kind: 'mask-blur', input: { source, radiusPx: 64 } })

    await processor.sharpenMask!({ source, amount: 9, radiusPx: -3 })
    expect(backend.process).toHaveBeenLastCalledWith({
      kind: 'mask-sharpen',
      input: { source, amount: 3, radiusPx: 0 },
    })
  })

  it('rejects when the backend does not advertise the mask filter capability', async () => {
    const processor = new RustWasmImageProcessor(createBackend(['export']))
    await processor.initialize()
    expect(hasMaskFilterCapability(processor)).toBe(false)
    await expect(processor.blurMask!({ source, radiusPx: 8 })).rejects.toMatchObject({
      name: 'ImageProcessorError',
      code: 'UNSUPPORTED',
      capability: 'mask-blur',
    } satisfies Partial<ImageProcessorError>)
    await expect(processor.sharpenMask!({ source, amount: 1, radiusPx: 4 })).rejects.toMatchObject({
      code: 'UNSUPPORTED',
      capability: 'mask-sharpen',
    } satisfies Partial<ImageProcessorError>)
  })
})

describe('MaskFilterController', () => {
  function fakeProcessor() {
    const calls: Array<{ kind: 'blur' | 'sharpen'; source: ProcessorSource }> = []
    const result: AssetResult = {
      assetId: 'filtered',
      blob: new Blob(['filtered'], { type: 'image/png' }),
      width: 8,
      height: 8,
      mimeType: 'image/png',
    }
    return {
      calls,
      processor: {
        capabilities: new Set<ProcessorCapability>(['mask-blur', 'mask-sharpen']),
        blurMask: vi.fn(async (input: { source: ProcessorSource; radiusPx: number }) => {
          calls.push({ kind: 'blur', source: input.source })
          return result
        }),
        sharpenMask: vi.fn(async (input: { source: ProcessorSource; amount: number; radiusPx: number }) => {
          calls.push({ kind: 'sharpen', source: input.source })
          return result
        }),
      },
    }
  }

  it('always previews from the captured original mask (never from the previous result)', async () => {
    const { calls, processor } = fakeProcessor()
    const controller = new MaskFilterController(processor)
    controller.begin(source)
    const blur = await controller.preview('blur', { radiusPx: 8, amount: 0 })
    const sharpen = await controller.preview('sharpen', { radiusPx: 4, amount: 1.5 })
    expect(blur?.kind).toBe('blur')
    expect(sharpen?.kind).toBe('sharpen')
    expect(sharpen?.radiusPx).toBe(4)
    expect(sharpen?.amount).toBe(1.5)
    expect(calls).toHaveLength(2)
    // 第二次预览仍以**原始 source** 调用，而不是第一次的结果 blob。
    expect(calls[0]!.source).toBe(source)
    expect(calls[1]!.source).toBe(source)
  })

  it('drops late results after cancel and after switching the target', async () => {
    const { processor } = fakeProcessor()
    const controller = new MaskFilterController(processor)
    controller.begin(source)
    const pending = controller.preview('blur', { radiusPx: 8, amount: 0 })
    controller.cancel()
    await expect(pending).resolves.toBeUndefined()

    // 换目标：旧请求返回后丢弃；新 base 生效。
    controller.begin(source)
    const stale = controller.preview('blur', { radiusPx: 8, amount: 0 })
    const nextSource: ProcessorSource = { ...source, assetId: 'mask-2' }
    controller.begin(nextSource)
    await expect(stale).resolves.toBeUndefined()
    const fresh = await controller.preview('blur', { radiusPx: 8, amount: 0 })
    expect(fresh).not.toBeUndefined()
    expect(processor.blurMask!.mock.calls.at(-1)![0].source).toBe(nextSource)
  })
})

describe('FIX-MASKFILTER-RACE：异步过期源与迟到 reject', () => {
  const result: AssetResult = {
    assetId: 'filtered',
    blob: new Blob(['filtered'], { type: 'image/png' }),
    width: 8,
    height: 8,
    mimeType: 'image/png',
  }
  const raceSource: ProcessorSource = { ...source, assetId: 'race-source' }

  function raceProcessor() {
    const processor = {
      capabilities: new Set<ProcessorCapability>(['mask-blur', 'mask-sharpen']),
      blurMask: vi.fn(async () => result),
      sharpenMask: vi.fn(async () => result),
    }
    return processor
  }

  it('does not install a late source read after the target changed', async () => {
    const processor = raceProcessor()
    const controller = new MaskFilterController(processor)
    let resolveSource: (value: ProcessorSource | undefined) => void = () => {}
    const pendingSource = new Promise<ProcessorSource | undefined>((resolve) => { resolveSource = resolve })
    const pendingBegin = controller.beginFrom(pendingSource)
    controller.cancel()
    resolveSource(raceSource)
    await expect(pendingBegin).resolves.toBe('stale')
    await expect(controller.preview('blur', { radiusPx: 8, amount: 0 })).resolves.toBeUndefined()
    expect(processor.blurMask).not.toHaveBeenCalled()
  })

  it('reports missing when the source read resolves empty for the current target', async () => {
    const controller = new MaskFilterController(raceProcessor())
    await expect(controller.beginFrom(Promise.resolve(undefined))).resolves.toBe('missing')
  })

  it('silently drops a late rejection after cancel', async () => {
    let rejectLate: (error: Error) => void = () => {}
    const processor = {
      capabilities: new Set<ProcessorCapability>(['mask-blur', 'mask-sharpen']),
      blurMask: vi.fn((() => new Promise<AssetResult>((_resolve, reject) => { rejectLate = reject })) as unknown as () => Promise<AssetResult>),
      sharpenMask: vi.fn(async () => result),
    }
    const controller = new MaskFilterController(processor)
    controller.begin(raceSource)
    const pending = controller.preview('blur', { radiusPx: 8, amount: 0 })
    controller.cancel()
    rejectLate(new Error('late failure'))
    await expect(pending).resolves.toBeUndefined()
  })

  it('still propagates a current rejection to the UI', async () => {
    const processor = {
      capabilities: new Set<ProcessorCapability>(['mask-blur', 'mask-sharpen']),
      blurMask: vi.fn(async () => { throw new Error('current failure') }),
      sharpenMask: vi.fn(async () => result),
    }
    const controller = new MaskFilterController(processor)
    controller.begin(raceSource)
    await expect(controller.preview('blur', { radiusPx: 8, amount: 0 })).rejects.toThrow('current failure')
  })
})

describe('FIX-MASKFILTER-RACE：Apply 写入前守卫', () => {
  it('does not reset or write when the session advances during apply', async () => {
    let session = 3
    let resetCalled = false
    const outcome = await runMaskFilterApply({
      session,
      currentSession: () => session,
      apply: async (shouldApply) => {
        // 模拟 Apply 期间目标/revision 改变（resetKey effect 递增 session）。
        session += 1
        expect(shouldApply()).toBe(false)
        return true
      },
      reset: () => { resetCalled = true },
    })
    expect(outcome).toBe('stale')
    expect(resetCalled).toBe(false)
  })

  it('applies and resets when the session is unchanged, and treats a refused write as stale', async () => {
    let session = 1
    const applied = await runMaskFilterApply({
      session,
      currentSession: () => session,
      apply: async (shouldApply) => shouldApply(),
      reset: () => { session += 1 },
    })
    expect(applied).toBe('applied')
    const stale = await runMaskFilterApply({
      session,
      currentSession: () => session,
      apply: async () => false,
      reset: () => { session += 1 },
    })
    expect(stale).toBe('stale')
  })

  it('reports failed only when the current write throws', async () => {
    const session = 1
    const outcome = await runMaskFilterApply({
      session,
      currentSession: () => session,
      apply: async () => { throw new Error('write failed') },
      reset: () => {},
    })
    expect(outcome).toBe('failed')
  })
})
