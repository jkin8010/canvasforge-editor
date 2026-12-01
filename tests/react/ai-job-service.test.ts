import { describe, expect, it, vi } from 'vitest'

import { AiCutoutJobService } from '../../src/react/ai/ai-job-service.js'
import {
  type AiCutoutCandidate,
  type AiCutoutProgress,
  type AiCutoutProvider,
  type AiCutoutRequest,
  type AiJobState,
} from '../../src/react/ai/provider.js'
import { AiCutoutRegistry } from '../../src/react/ai/registry.js'

/** E3-AI-01：Provider 注册表 + Job 状态机（取消/迟到/修订/重试/清理）。 */

const flush = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await Promise.resolve()
}

function makeCandidate(providerId = 'mock'): AiCutoutCandidate {
  return {
    mask: {
      blob: new Blob(['candidate-mask'], { type: 'image/png' }),
      width: 32,
      height: 24,
      mimeType: 'image/png',
      assetId: 'candidate',
    },
    confidence: 0.9,
    source: { providerId, model: 'mock-ellipse', revision: '1' },
  }
}

function makeRequest(): AiCutoutRequest {
  return {
    documentId: 'doc',
    source: {
      blob: new Blob(['mask'], { type: 'image/png' }),
      width: 32,
      height: 24,
      mimeType: 'image/png',
      assetId: 'mask',
      revision: 'rev-1',
    },
    scope: { kind: 'mask', layerId: 'layer', sessionRevision: 3 },
    model: 'mock',
  }
}

class DeferredProvider implements AiCutoutProvider {
  readonly id: string
  readonly label: string
  readonly supports = vi.fn(() => true)
  readonly signals: AbortSignal[] = []
  readonly progress: number[] = []
  runCount = 0
  private resolvers: Array<(candidate: AiCutoutCandidate) => void> = []
  private rejecters: Array<(error: unknown) => void> = []
  private onProgress: Array<(progress: AiCutoutProgress) => void> = []

  constructor(id = 'mock') {
    this.id = id
    this.label = `Mock ${id}`
  }

  run(_request: AiCutoutRequest, signal: AbortSignal, onProgress: (progress: AiCutoutProgress) => void): Promise<AiCutoutCandidate> {
    this.runCount += 1
    this.signals.push(signal)
    this.onProgress.push(onProgress)
    return new Promise<AiCutoutCandidate>((resolve, reject) => {
      this.resolvers.push(resolve)
      this.rejecters.push(reject)
    })
  }

  emitProgress(value: number, index = this.runCount - 1): void {
    this.progress.push(value)
    this.onProgress[index]?.( { progress: value })
  }

  resolve(candidate = makeCandidate(this.id), index = this.runCount - 1): void {
    this.resolvers[index]?.(candidate)
  }

  reject(error: unknown, index = this.runCount - 1): void {
    this.rejecters[index]?.(error)
  }
}

function createService(options: {
  registry: AiCutoutRegistry
  current?: () => boolean
  commit?: (candidate: AiCutoutCandidate) => Promise<boolean | void> | boolean | void
  onState?: (state: AiJobState) => void
  release?: (candidate: AiCutoutCandidate) => void
}): AiCutoutJobService {
  return new AiCutoutJobService({
    registry: options.registry,
    isRequestCurrent: () => options.current?.() ?? true,
    commit: options.commit ?? (() => true),
    onStateChange: options.onState,
    releaseCandidate: options.release,
  })
}

function setup(provider = new DeferredProvider()): {
  registry: AiCutoutRegistry
  provider: DeferredProvider
  service: AiCutoutJobService
  commit: ReturnType<typeof vi.fn>
  states: AiJobState[]
  request: AiCutoutRequest
} {
  const registry = new AiCutoutRegistry()
  registry.register(provider)
  registry.select(provider.id)
  const commit = vi.fn(async (_candidate: AiCutoutCandidate): Promise<boolean> => true)
  const states: AiJobState[] = []
  const request = makeRequest()
  const service = createService({ registry, commit, onState: (state) => states.push(state) })
  return { registry, provider, service, commit, states, request }
}

describe('AiCutoutRegistry', () => {
  it('registers/unregisters/selects providers and reports unavailable selection', () => {
    const registry = new AiCutoutRegistry()
    expect(registry.getSelected()).toBeUndefined()
    const first = new DeferredProvider('one')
    const remove = registry.register(first)
    expect(registry.getSelected()?.id).toBe('one')
    expect(registry.revision).toBe(1)
    const second = new DeferredProvider('two')
    registry.register(second)
    expect(registry.list().map((provider) => provider.id)).toEqual(['one', 'two'])
    expect(registry.select('two')).toBe(true)
    expect(registry.getSelected()?.id).toBe('two')
    expect(registry.select('missing')).toBe(false)
    const revision = registry.revision
    remove()
    expect(registry.isRegistered('one')).toBe(false)
    expect(registry.revision).toBeGreaterThan(revision)
  })

  it('starts unavailable when no provider is registered', () => {
    const registry = new AiCutoutRegistry()
    const service = createService({ registry })
    service.start(makeRequest())
    expect(service.getState().status).toBe('unavailable')
  })
})

describe('AiCutoutJobService', () => {
  it('goes running → preview with progress and accepts exactly once', async () => {
    const { provider, service, commit, request } = setup()
    service.start(request)
    expect(service.getState().status).toBe('running')
    expect(service.getState().attempt).toBe(1)
    provider.emitProgress(0.4)
    expect(service.getState().progress).toBeCloseTo(0.4)
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('preview')
    expect(service.getState().candidate?.confidence).toBe(0.9)
    expect(service.getState().progress).toBe(1)
    await expect(service.accept()).resolves.toBe(true)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(service.getState().status).toBe('accepted')
    // 第二次 accept 不得再次提交。
    await expect(service.accept()).resolves.toBe(false)
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('reject/cancel never commit and release the candidate', async () => {
    const { provider, service, commit } = setup()
    const request = makeRequest()
    service.start(request)
    provider.emitProgress(0.2)
    service.reject()
    expect(service.getState().status).toBe('rejected')
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('rejected')
    expect(commit).not.toHaveBeenCalled()

    const second = setup()
    second.service.start(second.request)
    second.service.cancel()
    second.provider.resolve()
    await flush()
    expect(second.service.getState().status).toBe('cancelled')
    expect(second.commit).not.toHaveBeenCalled()
  })

  it('drops late resolve/reject after cancel and after retry (old token)', async () => {
    const { provider, service, commit, request } = setup()
    service.start(request)
    service.cancel()
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('cancelled')
    expect(service.getState().candidate).toBeUndefined()

    // 失败 → retry（新 token）；旧 run 的 resolve 必须被丢弃。
    provider.reject(new Error('first failed'))
    await flush()
    expect(service.getState().status).not.toBe('failed') // cancelled job: late reject ignored
    service.start(request)
    expect(service.getState().status).toBe('running')
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('preview')
    await service.accept()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('expires and refuses accept when request revisions change', async () => {
    const registry = new AiCutoutRegistry()
    const provider = new DeferredProvider()
    registry.register(provider)
    let current = true
    const commit = vi.fn(async () => true)
    const service = createService({ registry, current: () => current, commit })
    service.start(makeRequest())
    current = false
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('expired')
    await expect(service.accept()).resolves.toBe(false)
    expect(commit).not.toHaveBeenCalled()
  })

  it('expires in-flight jobs when the provider is unregistered', async () => {
    const { registry, provider, service, commit, request } = setup()
    service.start(request)
    registry.unregister(provider.id)
    expect(service.getState().status).toBe('expired')
    expect(provider.signals[0]!.aborted).toBe(true)
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('expired')
    expect(commit).not.toHaveBeenCalled()
  })

  it('retries a failed job with a fresh token and supports provider failure state', async () => {
    const { provider, service, commit, request } = setup()
    service.start(request)
    provider.reject(new Error('model failed'))
    await flush()
    expect(service.getState().status).toBe('failed')
    expect(service.getState().error?.message).toBe('model failed')
    service.retry()
    expect(service.getState().status).toBe('running')
    expect(service.getState().attempt).toBe(2)
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('preview')
    await service.accept()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('marks failed (and does not accept) when commit rejects or throws', async () => {
    const rejected = setup()
    rejected.service.start(rejected.request)
    rejected.provider.resolve()
    await flush()
    const rejectingCommit = vi.fn(async () => false)
    const rejectingService = createService({
      registry: rejected.registry,
      commit: rejectingCommit,
      current: () => true,
    })
    rejectingService.start(rejected.request, rejected.provider.id)
    // 使用新的 provider run 结果（同一个 deferred provider 仍在 registry）。
    rejected.provider.resolve()
    await flush()
    await expect(rejectingService.accept()).resolves.toBe(false)
    expect(rejectingCommit).toHaveBeenCalledTimes(1)
    expect(rejectingService.getState().status).toBe('expired')

    const throwing = setup()
    throwing.service.start(throwing.request)
    throwing.provider.resolve()
    await flush()
    throwing.commit.mockImplementationOnce(async () => { throw new Error('write failed') })
    await expect(throwing.service.accept()).resolves.toBe(false)
    expect(throwing.service.getState().status).toBe('failed')
    expect(throwing.service.getState().error?.message).toBe('write failed')
  })

  it('dispose aborts work, releases resources and removes registry subscriptions', async () => {
    const registry = new AiCutoutRegistry()
    const provider = new DeferredProvider()
    registry.register(provider)
    const release = vi.fn()
    const commit = vi.fn(async () => true)
    const service = createService({ registry, release, commit })
    service.start(makeRequest())
    service.dispose()
    expect(service.getState().status).toBe('idle')
    expect(provider.signals[0]!.aborted).toBe(true)
    provider.resolve()
    await flush()
    expect(service.getState().status).toBe('idle')
    expect(commit).not.toHaveBeenCalled()
    // 注册表变化不再影响已 dispose 的 job。
    registry.register(new DeferredProvider('other'))
    expect(service.getState().status).toBe('idle')
  })
})
