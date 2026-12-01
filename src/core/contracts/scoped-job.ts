import type { HistoryScopeManager } from './history-scope.js'

/**
 * 把一次异步作业绑定到某个活动 HistoryScope 的会话修订（sessionRevision）上。
 *
 * 解决的核心问题（见 docs/04-editor-architecture/scoped-history.md §5）：
 * 异步 Processor / AI 作业返回时，原来的目标可能已经被切层、切文档、撤销/重做
 * 或关闭子会话改变。此时结果必须被丢弃，而不是写回。
 *
 * 判定完全复用 `HistoryScopeManager.isCurrent`：scope 一关闭即失效，会话修订
 * 一推进即失效（`record` / `undo` / `redo` / `invalidate` 都会推进）。
 * 本模块不重复实现目标快照校验。
 */

export interface ScopedJobToken {
  readonly scopeId: string
  readonly sessionRevision: number
  readonly documentId?: string
}

/** `HistoryScopeManager` 中本模块需要的最小能力集。 */
export type ScopedJobScopes = Pick<HistoryScopeManager, 'get' | 'isCurrent'>

export function createAbortError(message: string): Error {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * 记录作业开始时的 scope 会话修订。作业返回后必须用
 * `isScopedJobCurrent` / `assertScopedJobCurrent` 校验，否则结果不得写回。
 */
export function beginScopedJob(
  scopes: ScopedJobScopes,
  scopeId: string,
  documentId?: string,
): ScopedJobToken {
  return { scopeId, sessionRevision: scopes.get(scopeId).sessionRevision, documentId }
}

/** scope 仍存在、会话修订未推进、文档未变时才为 true。 */
export function isScopedJobCurrent(scopes: ScopedJobScopes, token: ScopedJobToken): boolean {
  return scopes.isCurrent(token.scopeId, token.sessionRevision, token.documentId)
}

/** 作业结果已过期时抛出 `AbortError`，调用方据此静默丢弃结果。 */
export function assertScopedJobCurrent(
  scopes: ScopedJobScopes,
  token: ScopedJobToken,
  message = 'Scoped job is stale; the result was discarded',
): void {
  if (!isScopedJobCurrent(scopes, token)) throw createAbortError(message)
}
