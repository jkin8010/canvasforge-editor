import { createAbortError } from './scoped-job.js'

/**
 * 一个 EditorProvider 实例的作业作用域 + 会话存活标记。
 *
 * 存在的理由（见 DS-PROVIDER-SCOPE）：
 * - provider 必须只取消**自己**启动的异步 Processor 作业，而不是全局清理；
 * - 组件卸载 / 文档实例被替换后，旧 provider 闭包里仍在飞行中的异步回调会拿着
 *   `getCurrentDocument()`（仍指向旧文档）通过目标校验，从而把迟到结果写回一个已经
 *   被替换的文档。因此需要一个显式的"会话已失效"标记，让迟到结果在提交前被拒绝。
 *
 * 结构上不依赖 `src/processor`，避免 core → processor 的反向依赖。
 */

/** 只取消某一个作业作用域的最小结构类型。 */
export interface JobScopeCanceller {
  cancelScope(scopeId: string, reason?: string): void
}

export const EDITOR_SESSION_ENDED_MESSAGE = 'Editor session ended; the edit was discarded.'

export class EditorSessionScope {
  private alive = true

  constructor(readonly scopeId: string) {}

  get isAlive(): boolean {
    return this.alive
  }

  /**
   * 重新置为存活。挂载时调用；对 React StrictMode 的"effect 执行→清理→再执行"
   * 双重调用是幂等的，避免开发模式下会话被误判为已结束。
   */
  start(): void {
    this.alive = true
  }

  /** 标记会话结束（provider 卸载 / 文档实例被替换）。幂等。 */
  end(): void {
    this.alive = false
  }

  /**
   * 会话已结束时抛 `AbortError`，用于在真正改动文档之前拦下迟到的异步结果。
   */
  assertAlive(message: string = EDITOR_SESSION_ENDED_MESSAGE): void {
    if (!this.alive) throw createAbortError(message)
  }

  /**
   * 取消本会话作用域内在途的 Processor 作业。**永远不做全局清理** ——
   * `cancelPending` 会连带中止其它会话的作业，正是本卡要消除的行为。
   */
  cancelInFlight(canceller: JobScopeCanceller | null | undefined, reason: string): void {
    canceller?.cancelScope(this.scopeId, reason)
  }
}
