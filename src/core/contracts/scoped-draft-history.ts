import type { HistoryTransaction } from '../history/history-types.js'
import type { HistoryScopeManager } from './history-scope.js'

/**
 * In-memory, immutable-value draft history bound to one active HistoryScope.
 * The caller owns the values and should replace (not mutate) them on update.
 */
export class ScopedDraftHistory<T> {
  private readonly undoValues: T[] = []
  private readonly redoValues: T[] = []
  private sequence = 0
  private currentValue: T

  constructor(
    private readonly scopes: Pick<HistoryScopeManager, 'record' | 'undo' | 'redo'>,
    readonly scopeId: string,
    initialValue: T,
    private readonly equals: (left: T, right: T) => boolean = Object.is,
  ) {
    this.currentValue = initialValue
  }

  get value(): T { return this.currentValue }
  get canUndo(): boolean { return this.undoValues.length > 0 }
  get canRedo(): boolean { return this.redoValues.length > 0 }

  update(nextValue: T, label = 'Edit draft'): T {
    if (this.equals(this.currentValue, nextValue)) return this.currentValue
    this.scopes.record(this.scopeId, this.createTransaction(label))
    this.undoValues.push(this.currentValue)
    this.redoValues.length = 0
    this.currentValue = nextValue
    return this.currentValue
  }

  undo(): T {
    if (!this.canUndo) return this.currentValue
    const transaction = this.scopes.undo(this.scopeId)
    if (!transaction) return this.currentValue
    this.redoValues.push(this.currentValue)
    this.currentValue = this.undoValues.pop()!
    return this.currentValue
  }

  redo(): T {
    if (!this.canRedo) return this.currentValue
    const transaction = this.scopes.redo(this.scopeId)
    if (!transaction) return this.currentValue
    this.undoValues.push(this.currentValue)
    this.currentValue = this.redoValues.pop()!
    return this.currentValue
  }

  private createTransaction(label: string): HistoryTransaction {
    return {
      id: `${this.scopeId}:draft-${++this.sequence}`,
      kind: 'interaction',
      source: 'user',
      baseRevision: 0,
      label,
      forwardPatches: [],
      reversePatches: [],
      affectedLayerIds: [],
    }
  }
}
