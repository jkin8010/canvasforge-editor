import type {
  AiCutoutCandidate,
  AiCutoutProvider,
  AiCutoutRequest,
  AiJobError,
  AiJobState,
} from './provider.js'
import type { AiCutoutRegistryLike } from './registry.js'

/**
 * E3-AI-01：AI 抠图 Job 状态机（**不依赖 React**，可单测）。
 *
 * 核心保证：
 * - 每次 start/retry 生成新 token；旧 token 的 resolve/reject/progress 一律丢弃；
 * - 结果交付与 accept 前都复核 provider 注册状态 + request 修订（document/source/mask/scope）；
 * - accept 只调用一次 commit；commit 失败/拒绝不产生部分写入（由 UI 以单次 applyPatches 保证原子）；
 * - cancel/reject/expire/dispose 都会 abort 在途 Provider 并释放候选资源。
 */
export interface AiCutoutJobServiceOptions {
  readonly registry: AiCutoutRegistryLike
  /** documentId / source revision / mask revision / scope sessionRevision 是否仍与当前一致。 */
  isRequestCurrent(request: AiCutoutRequest): boolean
  /** UI 负责用**单次 applyPatches** 原子写回；返回 false 表示复核失败未写入。 */
  /** true/undefined = 已写入；false = 写入前复核失败、未写入任何内容。 */
  commit(candidate: AiCutoutCandidate): Promise<boolean | void> | boolean | void
  onStateChange?(state: AiJobState): void
  /** 候选资源释放（例如 Object URL）；reject/cancel/expire/dispose 时调用。 */
  releaseCandidate?(candidate: AiCutoutCandidate): void
}

export const INITIAL_AI_JOB_STATE: AiJobState = {
  status: 'idle',
  progress: 0,
  attempt: 0,
  token: 0,
}

function toAbortError(): Error {
  const error = new Error('AI cutout job aborted')
  error.name = 'AbortError'
  return error
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function normalizeError(error: unknown): AiJobError {
  if (error instanceof Error) return { code: error.name || 'error', message: error.message }
  return { code: 'error', message: String(error) }
}

export class AiCutoutJobService {
  private state: AiJobState = INITIAL_AI_JOB_STATE
  private tokenSequence = 0
  private controller: AbortController | undefined
  private request: AiCutoutRequest | undefined
  private providerId: string | undefined
  private registryRevision = -1
  private committing = false
  private disposed = false
  private readonly unsubscribeRegistry: () => void

  constructor(private readonly options: AiCutoutJobServiceOptions) {
    this.unsubscribeRegistry = options.registry.subscribe(() => {
      // Provider 注册/注销/选择变化 ⇒ 在途 job 一律过期（不得再交付/提交）。
      if (this.state.status === 'running' || this.state.status === 'preview') this.expire('provider-changed')
    })
  }

  getState(): AiJobState {
    return this.state
  }

  start(request?: AiCutoutRequest, providerId?: string): AiJobState {
    if (this.disposed) return this.state
    if (request) this.request = request
    const selectedId = providerId ?? this.providerId ?? this.options.registry.getSelected()?.id
    const provider = selectedId ? this.options.registry.get(selectedId) : this.options.registry.getSelected()
    if (!this.request || !provider) {
      this.abortCurrent()
      this.emit({ status: 'unavailable', progress: 0, candidate: undefined, error: undefined, providerId: undefined })
      return this.state
    }
    if (!provider.supports(this.request)) {
      this.abortCurrent()
      this.emit({
        status: 'failed',
        progress: 0,
        candidate: undefined,
        providerId: provider.id,
        error: { code: 'unsupported', message: `AI cutout provider ${provider.id} does not support this request.` },
      })
      return this.state
    }

    this.abortCurrent()
    const attempt = this.state.attempt + 1
    const token = ++this.tokenSequence
    const controller = new AbortController()
    this.controller = controller
    this.providerId = provider.id
    this.registryRevision = this.options.registry.revision
    this.emit({
      status: 'running',
      progress: 0,
      attempt,
      providerId: provider.id,
      candidate: undefined,
      error: undefined,
      token,
    })
    const currentRequest = this.request
    void this.runProvider(provider, currentRequest, token, controller)
    return this.state
  }

  cancel(): AiJobState {
    if (this.state.status !== 'running' && this.state.status !== 'preview') return this.state
    this.abortCurrent()
    this.emit({ status: 'cancelled', progress: 0, candidate: undefined, error: undefined })
    return this.state
  }

  retry(): AiJobState {
    if (this.state.status !== 'failed' && this.state.status !== 'cancelled' && this.state.status !== 'expired') return this.state
    return this.start(this.request, this.providerId)
  }

  async accept(candidate?: AiCutoutCandidate): Promise<boolean> {
    const current = candidate ?? this.state.candidate
    if (this.disposed || this.committing || this.state.status !== 'preview' || !current) return false
    if (!this.request || !this.isResultCurrent()) {
      this.expire('revision-changed')
      return false
    }
    this.committing = true
    try {
      const result = await this.options.commit(current)
      const applied = typeof result === 'boolean' ? result : true
      if (!applied) {
        this.expire('commit-rejected')
        return false
      }
      this.releaseCandidate(current)
      this.emit({ status: 'accepted', progress: 1, candidate: undefined, error: undefined })
      return true
    } catch (error) {
      this.emit({ status: 'failed', progress: 0, candidate: current, error: normalizeError(error) })
      return false
    } finally {
      this.committing = false
    }
  }

  reject(): AiJobState {
    if (this.state.status !== 'running' && this.state.status !== 'preview') return this.state
    this.abortCurrent()
    this.emit({ status: 'rejected', progress: 0, candidate: undefined, error: undefined })
    return this.state
  }

  expire(reason = 'expired'): AiJobState {
    if (this.state.status !== 'running' && this.state.status !== 'preview') return this.state
    this.abortCurrent()
    this.emit({
      status: 'expired',
      progress: 0,
      candidate: undefined,
      error: { code: 'expired', message: reason },
    })
    return this.state
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abortCurrent()
    this.unsubscribeRegistry()
    this.emit({ status: 'idle', progress: 0, candidate: undefined, error: undefined })
  }

  private async runProvider(
    provider: AiCutoutProvider,
    request: AiCutoutRequest,
    token: number,
    controller: AbortController,
  ): Promise<void> {
    try {
      const candidate = await provider.run(request, controller.signal, (progress) => {
        if (token !== this.tokenSequence || this.state.status !== 'running') return
        if (!this.isProviderCurrent() || !this.isCurrentRequest()) {
          this.expire('revision-changed')
          return
        }
        const normalized = Number.isFinite(progress.progress) ? Math.max(0, Math.min(1, progress.progress)) : 0
        this.emit({ progress: normalized })
      })
      if (token !== this.tokenSequence) return
      if (this.state.status !== 'running') return
      if (!this.isProviderCurrent() || !this.isCurrentRequest()) {
        this.expire('revision-changed')
        return
      }
      this.emit({ status: 'preview', progress: 1, candidate, error: undefined })
    } catch (error) {
      if (token !== this.tokenSequence) return
      if (this.state.status !== 'running') return
      if (isAbortError(error) || controller.signal.aborted) return
      if (!this.isProviderCurrent() || !this.isCurrentRequest()) {
        this.expire('revision-changed')
        return
      }
      this.emit({ status: 'failed', progress: 0, error: normalizeError(error) })
    }
  }

  private isProviderCurrent(): boolean {
    return Boolean(this.providerId)
      && this.options.registry.isRegistered(this.providerId!)
      && this.options.registry.revision === this.registryRevision
  }

  private isCurrentRequest(): boolean {
    return Boolean(this.request) && this.options.isRequestCurrent(this.request!)
  }

  private isResultCurrent(): boolean {
    return this.isProviderCurrent() && this.isCurrentRequest()
  }

  private abortCurrent(): void {
    this.tokenSequence += 1
    if (this.controller) {
      this.controller.abort()
      this.controller = undefined
    }
    if (this.state.candidate) this.releaseCandidate(this.state.candidate)
  }

  private releaseCandidate(candidate: AiCutoutCandidate): void {
    try {
      this.options.releaseCandidate?.(candidate)
    } catch {
      // 资源释放失败不影响状态机。
    }
  }

  private emit(patch: Partial<AiJobState>): void {
    this.state = { ...this.state, ...patch }
    this.options.onStateChange?.(this.state)
  }
}

export { toAbortError }
