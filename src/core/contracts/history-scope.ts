import { HistoryManager } from '../history/history-manager.js'
import type { HistoryTransaction } from '../history/history-types.js'

/**
 * 子 History 的作用域种类。
 *
 * `warp`（WARP-02）：局部网格变形草稿的独立作用域。进入 Warp 后拖拽控制点只改草稿，
 * 不逐帧写入主 History；确认时在主 History 记一笔可重放事务，取消则整体丢弃草稿。
 * 该成员目前没有独立的行为分支（HistoryScopeManager 对 kind 不做区分），
 * 只用于让 Warp 子会话在描述符层面与其他子作用域区分开。
 */
export type HistoryScopeKind = 'document' | 'mask' | 'texture' | 'animation' | 'warp'

export interface HistoryScopeDescriptor {
  scopeId: string
  kind: HistoryScopeKind
  documentId: string
  parentScopeId?: string
  targetLayerId?: string
  targetMaskId?: string
  baseRevision: string
}

export interface ActiveHistoryScope extends HistoryScopeDescriptor {
  sessionRevision: number
  history: HistoryManager
}

export class HistoryScopeManager {
  private readonly scopes = new Map<string, ActiveHistoryScope>()
  private readonly issuedScopeIds = new Set<string>()
  private activeScopeId: string | undefined

  open(descriptor: HistoryScopeDescriptor): ActiveHistoryScope {
    if (this.issuedScopeIds.has(descriptor.scopeId)) throw new Error(`History scope id has already been used: ${descriptor.scopeId}`)
    const scope: ActiveHistoryScope = { ...descriptor, sessionRevision: 0, history: new HistoryManager() }
    this.issuedScopeIds.add(scope.scopeId)
    this.scopes.set(scope.scopeId, scope)
    this.activeScopeId = scope.scopeId
    return scope
  }

  close(scopeId: string): void {
    if (!this.scopes.delete(scopeId)) throw new Error(`Unknown history scope: ${scopeId}`)
    if (this.activeScopeId === scopeId) this.activeScopeId = undefined
  }

  activate(scopeId: string): ActiveHistoryScope {
    const scope = this.get(scopeId)
    this.activeScopeId = scopeId
    return scope
  }

  get(scopeId: string): ActiveHistoryScope {
    const scope = this.scopes.get(scopeId)
    if (!scope) throw new Error(`Unknown history scope: ${scopeId}`)
    return scope
  }

  getActive(): ActiveHistoryScope | undefined {
    return this.activeScopeId ? this.scopes.get(this.activeScopeId) : undefined
  }

  isCurrent(scopeId: string, sessionRevision: number, documentId?: string): boolean {
    const scope = this.scopes.get(scopeId)
    return scope !== undefined
      && scope.sessionRevision === sessionRevision
      && (documentId === undefined || scope.documentId === documentId)
  }

  record(scopeId: string, transaction: HistoryTransaction): void {
    const scope = this.get(scopeId)
    scope.history.record(transaction)
    scope.sessionRevision += 1
  }

  undo(scopeId: string): HistoryTransaction | undefined {
    const scope = this.get(scopeId)
    const transaction = scope.history.takeUndo()
    if (transaction) scope.sessionRevision += 1
    return transaction
  }

  redo(scopeId: string): HistoryTransaction | undefined {
    const scope = this.get(scopeId)
    const transaction = scope.history.takeRedo()
    if (transaction) scope.sessionRevision += 1
    return transaction
  }

  invalidate(scopeId: string): number {
    const scope = this.get(scopeId)
    scope.sessionRevision += 1
    return scope.sessionRevision
  }
}
