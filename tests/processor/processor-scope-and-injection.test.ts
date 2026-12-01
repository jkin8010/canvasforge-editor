import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ProcessorFailureInjection,
  type AssetResult,
  type ProcessorCapability,
  type ProcessorOperation,
  type ProcessorSource,
  type RustWasmProcessorBackend,
} from '../../src/processor/index.js'
import { RustWasmImageProcessor } from '../../src/processor/index.js'

const source: ProcessorSource = {
  assetId: 'input',
  blob: new Blob(['pixels'], { type: 'image/png' }),
  width: 4,
  height: 4,
  mimeType: 'image/png',
}

function result(assetId: string): AssetResult {
  return {
    assetId,
    blob: new Blob(['result'], { type: 'image/png' }),
    width: 4,
    height: 4,
    mimeType: 'image/png',
    sourceOperation: 'filter',
  }
}

function createBackend(capabilities: ProcessorCapability[] = ['filter', 'export']): RustWasmProcessorBackend {
  return {
    version: 'test-backend',
    capabilities: new Set(capabilities),
    initialize: vi.fn(),
    process: vi.fn(async (operation: ProcessorOperation) => result(`result:${operation.kind}`)),
    export: vi.fn(async () => new Blob(['export'])),
    dispose: vi.fn(),
  }
}

/** 测试自己持有注入器：这就是"库内不存在全局单例"的直接体现。 */
function createInjection(isEnabled: () => boolean = () => true): ProcessorFailureInjection {
  return new ProcessorFailureInjection({ isEnabled })
}

/**
 * 复现真实后端的失败语义：`playground/rust-wasm-processor.ts:72` 的 `cancelPending`
 * 会 `generation++`，而每个在途操作返回时都走 `assertGeneration`（同文件 `:225-228`）
 * 抛 AbortError —— 即"取消是全局的"。
 *
 * 之所以需要这个 fake：原先的 `createBackend()` **没有定义 `cancelPending`**，导致
 * `RustWasmImageProcessor.cancelJobs` 里通知后端那一行是 no-op，测试永远发现不了
 * "scoped 取消其实会全局失效"这个缺口。本 fake 让那一行真正被执行到。
 */
function createGenerationBackend(capabilities: ProcessorCapability[] = ['filter', 'channel', 'export']) {
  let generation = 0
  const deferred: ((value: AssetResult) => void)[] = []
  const abort = (message: string): Error => {
    const error = new Error(message)
    error.name = 'AbortError'
    return error
  }
  const cancelPending = vi.fn(() => { generation += 1 })
  const backend: RustWasmProcessorBackend = {
    version: 'generation-backend',
    capabilities: new Set(capabilities),
    initialize: vi.fn(),
    process: vi.fn(() => {
      const requestGeneration = generation
      return new Promise<AssetResult>((resolve, reject) => {
        deferred.push((value) => {
          if (requestGeneration !== generation) {
            reject(abort('Processor target changed before the operation completed.'))
            return
          }
          resolve(value)
        })
      })
    }),
    export: vi.fn(async () => {
      const requestGeneration = generation
      await Promise.resolve()
      if (requestGeneration !== generation) throw abort('Processor target changed before the operation completed.')
      return new Blob(['export'])
    }),
    dispose: vi.fn(),
    cancelPending,
  }
  return { backend, cancelPending, deferred, currentGeneration: () => generation }
}

describe('RustWasmImageProcessor job scopes', () => {
  it('shares initialization state with scoped views', async () => {
    const backend = createBackend()
    const processor = new RustWasmImageProcessor(backend)
    const scoped = processor.forScope('mask-editor')

    await scoped.initialize()
    await scoped.applyFilter({ source, filter: 'grayscale' })

    expect(backend.initialize).toHaveBeenCalledTimes(1)
    expect(backend.process).toHaveBeenCalledTimes(1)
  })

  it('cancels only the jobs started through the given scope, without invalidating the backend globally', async () => {
    const { backend, cancelPending, deferred, currentGeneration } = createGenerationBackend()
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    const maskJob = processor.forScope('mask-editor').applyFilter({ source, filter: 'grayscale' })
    const parentJob = processor.applyFilter({ source, filter: 'grayscale' })
    expect(currentGeneration()).toBe(0)

    processor.cancelScope('mask-editor', 'session closed')

    await expect(maskJob).rejects.toMatchObject({ name: 'AbortError', message: 'session closed' })

    // 可证伪点 1：scoped 取消不得通知后端做全局失效。
    expect(cancelPending).not.toHaveBeenCalled()
    expect(currentGeneration()).toBe(0)

    // 可证伪点 2：在真实后端的 generation 语义下，root 作业仍能成功返回。
    // （修复前 generation 已被 bump，这里会以 AbortError 落定。）
    deferred[1]!(result('parent'))
    await expect(parentJob).resolves.toMatchObject({ assetId: 'parent' })
  })

  it('cancels every pending job and invalidates backend work when no scope is given', async () => {
    const { backend, cancelPending, currentGeneration } = createGenerationBackend()
    const processor = new RustWasmImageProcessor(backend)
    await processor.initialize()

    const maskJob = processor.forScope('mask-editor').applyFilter({ source, filter: 'grayscale' })
    const parentJob = processor.applyFilter({ source, filter: 'grayscale' })

    processor.cancelPending('document changed')

    await expect(maskJob).rejects.toMatchObject({ name: 'AbortError' })
    await expect(parentJob).rejects.toMatchObject({ name: 'AbortError' })

    // 全清语义保持不变：必须通知后端，后端在途工作一并失效。
    expect(cancelPending).toHaveBeenCalledWith('document changed')
    expect(currentGeneration()).toBe(1)
  })
})

describe('processor failure injection', () => {
  it('stays inert while the injected gate is closed', async () => {
    const injection = createInjection(() => false)
    expect(injection.status()).toMatchObject({ enabled: false, armed: false })
    expect(() => injection.arm({ error: new Error('nope') })).toThrowError(/disabled/)

    const backend = createBackend()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()

    await expect(processor.applyFilter({ source, filter: 'grayscale' })).resolves.toMatchObject({
      assetId: 'result:filter',
    })
  })

  it('fails the matching operation once and maps it to a runtime error', async () => {
    const backend = createBackend()
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ kind: 'filter', error: new Error('injected filter failure') })

    await expect(processor.applyFilter({ source, filter: 'grayscale' })).rejects.toMatchObject({
      name: 'ImageProcessorError',
      code: 'RUNTIME_ERROR',
    })
    expect(backend.process).not.toHaveBeenCalled()

    // 一次性：下一次调用正常执行，证明失败确实来自注入而不是后端损坏。
    await expect(processor.applyFilter({ source, filter: 'grayscale' })).resolves.toMatchObject({
      assetId: 'result:filter',
    })
  })

  it('only fails the requested kind', async () => {
    const backend = createBackend(['filter', 'channel', 'export'])
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ kind: 'filter', error: new Error('injected') })

    await expect(processor.previewChannel({ source, channel: 'red' })).resolves.toMatchObject({
      assetId: 'result:channel',
    })
  })

  it('delays an operation and drops it if it is canceled during the delay', async () => {
    const backend = createBackend()
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    const scoped = processor.forScope('mask-editor')
    injection.arm({ kind: 'filter', delayMs: 200 })

    const started = Date.now()
    const job = scoped.applyFilter({ source, filter: 'grayscale' })
    processor.cancelScope('mask-editor', 'session closed')

    await expect(job).rejects.toMatchObject({ name: 'AbortError' })
    // 关键可证伪点：被取消的作业从未真正执行后端，因此不可能产生迟到结果。
    expect(backend.process).not.toHaveBeenCalled()
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('reports its status so a test can assert the hook was actually armed', () => {
    const injection = createInjection()
    expect(injection.status()).toMatchObject({ enabled: true, armed: false })

    injection.arm({ kind: 'filter', error: new Error('x') })
    expect(injection.status()).toMatchObject({ enabled: true, armed: true, remaining: 0 })

    injection.disarm()
    expect(injection.status()).toMatchObject({ armed: false })
  })

  it('shares the injected seam with scoped views', async () => {
    const backend = createBackend()
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ kind: 'filter', error: new Error('scoped failure') })

    // Mask Editor 走的是 `forScope(...)` 视图（见 editor-provider），注入缝必须随之传递，
    // 否则 E2E 的子会话失败注入会静默失效。
    await expect(processor.forScope('mask-editor').applyFilter({ source, filter: 'grayscale' }))
      .rejects.toMatchObject({ name: 'ImageProcessorError', code: 'RUNTIME_ERROR' })
  })
})

/**
 * P2-1 回归：注入钩子必须是**显式依赖注入缝**，而不是页面里一个可以随便打开的全局开关。
 *
 * 旧实现里 `RustWasmImageProcessor` 构造时会自装 `globalThis.__canvasforgeProcessorFailureInjection`，
 * 于是任何人只要在页面启动前把 `__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__` 设为 true，
 * 生产 bundle 里也会长出这条钩子。下面两个用例把"库内不存在该钩子"钉死：
 * 1. 入口不再导出任何"装句柄 / 读标志 / 取全局单例"的 API；
 * 2. 即使标志为 true，单独构造并运行库内处理器也不会安装任何全局句柄。
 */
describe('processor failure injection is an explicit dependency-injection seam', () => {
  const LEGACY_FLAG = '__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__'
  const LEGACY_GLOBAL = '__canvasforgeProcessorFailureInjection'

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[LEGACY_FLAG]
    delete (globalThis as Record<string, unknown>)[LEGACY_GLOBAL]
  })

  it('keeps no global installation or flag-reading API on the library entry point', async () => {
    const library = await import('../../src/processor/index.js')
    const names = Object.keys(library)

    expect(names).not.toContain('installProcessorFailureInjectionGlobal')
    expect(names).not.toContain('isProcessorFailureInjectionEnabled')
    expect(names).not.toContain('getProcessorFailureInjection')
    expect(names).not.toContain('PROCESSOR_FAILURE_INJECTION_FLAG')
    expect(names).not.toContain('PROCESSOR_FAILURE_INJECTION_GLOBAL')
    // 注入实现本身仍然可用（调用方需要它来显式注入）。
    expect(names).toContain('ProcessorFailureInjection')
  })

  it('never installs a global handle, even when the global opt-in flag is true', async () => {
    ;(globalThis as Record<string, unknown>)[LEGACY_FLAG] = true
    const backend = createBackend()
    // 关键：不传 `failureInjection` —— 这正是生产宿主的构造方式。
    const processor = new RustWasmImageProcessor(backend)

    expect((globalThis as Record<string, unknown>)[LEGACY_GLOBAL]).toBeUndefined()

    await processor.initialize()
    await expect(processor.applyFilter({ source, filter: 'grayscale' })).resolves.toMatchObject({
      assetId: 'result:filter',
    })
    await expect(processor.export({ source, format: 'image/png' })).resolves.toBeInstanceOf(Blob)

    expect((globalThis as Record<string, unknown>)[LEGACY_GLOBAL]).toBeUndefined()
    expect(backend.process).toHaveBeenCalledTimes(1)
    expect(backend.export).toHaveBeenCalledTimes(1)
  })
})

/**
 * P2-2 回归：`plan()` 必须严格匹配声明过的 `kind` / `capability`。
 *
 * 旧实现只在**双方都非 undefined** 时才比较 capability，而 `export()` 调
 * `plan('export')` 不传 capability —— 于是一条 `{ capability: 'filter' }` 规则
 * 会把导出一起延迟/失败。
 */
describe('processor failure injection rule matching', () => {
  it('does not let a capability-scoped rule affect export', async () => {
    const backend = createBackend(['filter', 'export'])
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ capability: 'filter', error: new Error('capability-scoped rule leaked into export') })

    // 若不触发该规则：导出走真实后端并成功；若误伤：导出抛 RUNTIME_ERROR。
    await expect(processor.export({ source, format: 'image/png' })).resolves.toBeInstanceOf(Blob)
    expect(backend.export).toHaveBeenCalledTimes(1)
    // 规则未被消费：仍然 armed，且一次都没触发。
    expect(injection.status()).toMatchObject({ armed: true, firedCount: 0, remaining: 0 })
  })

  it('still fires a capability-scoped rule on the operation carrying that capability', async () => {
    const backend = createBackend(['filter', 'channel'])
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ capability: 'channel', error: new Error('channel only') })

    await expect(processor.applyFilter({ source, filter: 'grayscale' })).resolves.toMatchObject({
      assetId: 'result:filter',
    })
    await expect(processor.previewChannel({ source, channel: 'red' })).rejects.toMatchObject({
      name: 'ImageProcessorError',
      code: 'RUNTIME_ERROR',
    })
    expect(injection.status()).toMatchObject({ armed: false, firedCount: 1 })
  })

  it('still fails an export when the rule targets kind: export', async () => {
    const backend = createBackend(['export'])
    const injection = createInjection()
    const processor = new RustWasmImageProcessor(backend, { failureInjection: injection })
    await processor.initialize()
    injection.arm({ kind: 'export', error: new Error('injected export failure') })

    await expect(processor.export({ source, format: 'image/png' })).rejects.toMatchObject({
      name: 'ImageProcessorError',
      code: 'RUNTIME_ERROR',
    })
    expect(backend.export).not.toHaveBeenCalled()
    expect(injection.status()).toMatchObject({ armed: false, firedCount: 1 })

    // 一次性：下一次导出正常执行。
    await expect(processor.export({ source, format: 'image/png' })).resolves.toBeInstanceOf(Blob)
    expect(backend.export).toHaveBeenCalledTimes(1)
  })
})
