import { describe, expect, it } from 'vitest'

import type { AssetResult, ProcessorOperation, RustWasmProcessorBackend } from '../../src/processor/index.js'
import {
  createProcessorStatusTracker,
  selectRuntimeStatus,
  wrapBackendWithStatus,
  type ProcessorStatus,
} from '../../playground/processor-status.js'

/**
 * FIX-LAB-01（F3）单元测试：底栏"请求中 / 已就绪 / 不可用"三态必须由**事实**推导。
 *
 * 可证伪点（任一处回退 ⇒ 对应用例红）：
 *  - `selectRuntimeStatus` 在 `processorStatus === 'ready'` 时返回 `wasm`（而不是 `wasmReady`）
 *    ⇒ "已请求但已成功过仍显示 loading/unavailable"这一病根就回来了；
 *  - `wrapBackendWithStatus` 不再在 `process` 成功时 `markOperationSuccess()`
 *    ⇒ 状态永远停在 requested；
 *  - 失败后不再 `markOperationFailure()` ⇒ 不可用态会假装成"已请求"。
 */

function assetResult(mimeType = 'image/png'): AssetResult {
  return { assetId: 'probe-asset', blob: new Blob([new Uint8Array([1, 2, 3])], { type: mimeType }), width: 2, height: 2, mimeType }
}

interface BackendHarness {
  backend: RustWasmProcessorBackend
  calls: ProcessorOperation[]
  failNext: { process?: boolean; export?: boolean; initialize?: boolean }
}

function createHarness(): BackendHarness {
  const calls: ProcessorOperation[] = []
  const failNext: BackendHarness['failNext'] = {}
  const backend: RustWasmProcessorBackend = {
    version: 'probe',
    capabilities: new Set(['mask']),
    async initialize() {
      if (failNext.initialize) { failNext.initialize = false; throw new Error('initialize failed') }
    },
    async process(operation) {
      calls.push(operation)
      if (failNext.process) { failNext.process = false; throw new Error('process failed') }
      return assetResult()
    },
    async export() {
      if (failNext.export) { failNext.export = false; throw new Error('export failed') }
      return new Blob([new Uint8Array([9])], { type: 'image/png' })
    },
  }
  return { backend, calls, failNext }
}

const PROBE_SOURCE = { assetId: 'probe', blob: new Blob([new Uint8Array([1])], { type: 'image/png' }), width: 1, height: 1, mimeType: 'image/png' }
const RASTERIZE: ProcessorOperation = { kind: 'rasterize', input: { source: PROBE_SOURCE } }

describe('playground processor status tracker (F3)', () => {
  it('starts as "requested" — a created processor is not yet proven usable', () => {
    expect(createProcessorStatusTracker().status).toBe('requested')
  })

  it('moves to "ready" only after a real operation succeeded', () => {
    const tracker = createProcessorStatusTracker()
    tracker.markOperationSuccess()
    expect(tracker.status).toBe('ready')
  })

  it('moves to "unavailable" on failure and back to "ready" on a later success', () => {
    const tracker = createProcessorStatusTracker()
    tracker.markOperationFailure()
    expect(tracker.status).toBe('unavailable')
    tracker.markOperationSuccess()
    expect(tracker.status).toBe('ready')
  })

  it('accepts an explicit initial status for a processor that was never created', () => {
    expect(createProcessorStatusTracker({ initial: 'unavailable' }).status).toBe('unavailable')
  })

  it('notifies the host only on real transitions', () => {
    const seen: ProcessorStatus[] = []
    const tracker = createProcessorStatusTracker({ onChange: (status) => seen.push(status) })
    tracker.markOperationSuccess()
    tracker.markOperationSuccess()
    tracker.markOperationFailure()
    expect(seen).toEqual(['ready', 'unavailable'])
  })
})

describe('selectRuntimeStatus (F3)', () => {
  it('reports "ready" for the processor-less browser preview', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'ready', processorRequested: false })).toBe('ready')
  })

  it('reports "unavailable" when the runtime was explicitly requested unavailable', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'unavailable', processorRequested: false })).toBe('unavailable')
  })

  it('reports "wasm" (requested, not yet confirmed) while no operation has succeeded', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'wasm', processorRequested: true, processorStatus: 'requested' })).toBe('wasm')
  })

  it('reports "wasmReady" once the processor has succeeded — never loading/unavailable again', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'wasm', processorRequested: true, processorStatus: 'ready' })).toBe('wasmReady')
  })

  it('reports "unavailable" when a failure was observed', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'wasm', processorRequested: true, processorStatus: 'unavailable' })).toBe('unavailable')
  })

  it('reports "unavailable" when the requested processor was never created', () => {
    expect(selectRuntimeStatus({ requestedRuntime: 'wasm', processorRequested: false })).toBe('unavailable')
  })
})

describe('wrapBackendWithStatus (F3)', () => {
  it('marks ready after a successful process call', async () => {
    const tracker = createProcessorStatusTracker()
    const harness = createHarness()
    const wrapped = wrapBackendWithStatus(harness.backend, tracker)

    await wrapped.process(RASTERIZE)

    expect(tracker.status).toBe('ready')
    expect(harness.calls).toHaveLength(1)
  })

  it('marks ready after a successful export call', async () => {
    const tracker = createProcessorStatusTracker()
    const wrapped = wrapBackendWithStatus(createHarness().backend, tracker)

    await wrapped.export({ source: PROBE_SOURCE, format: 'image/png' })

    expect(tracker.status).toBe('ready')
  })

  it('marks unavailable when process fails and rethrows the original error (no silent success)', async () => {
    const tracker = createProcessorStatusTracker()
    const harness = createHarness()
    harness.failNext.process = true
    const wrapped = wrapBackendWithStatus(harness.backend, tracker)

    await expect(wrapped.process(RASTERIZE)).rejects.toThrow('process failed')
    expect(tracker.status).toBe('unavailable')
  })

  it('marks unavailable when initialize fails', async () => {
    const tracker = createProcessorStatusTracker()
    const harness = createHarness()
    harness.failNext.initialize = true
    const wrapped = wrapBackendWithStatus(harness.backend, tracker)

    await expect(wrapped.initialize?.()).rejects.toThrow('initialize failed')
    expect(tracker.status).toBe('unavailable')
  })

  it('keeps forwarding version/capabilities/cancelPending and resets status on dispose', async () => {
    const tracker = createProcessorStatusTracker()
    const harness = createHarness()
    const cancelReasons: Array<string | undefined> = []
    harness.backend.cancelPending = (reason) => cancelReasons.push(reason)
    const wrapped = wrapBackendWithStatus(harness.backend, tracker)

    expect(wrapped.version).toBe('probe')
    expect([...wrapped.capabilities]).toEqual(['mask'])
    await wrapped.process(RASTERIZE)
    expect(tracker.status).toBe('ready')
    wrapped.cancelPending?.('probe cancel')
    expect(cancelReasons).toEqual(['probe cancel'])
    await wrapped.dispose?.()
    expect(tracker.status).toBe('requested')
  })
})
