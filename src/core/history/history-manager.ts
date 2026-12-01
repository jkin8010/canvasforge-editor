import type { HistoryState } from '../commands/types.js'
import type { HistoryTransaction } from './history-types.js'

export class HistoryManager {
  private readonly undoStack: HistoryTransaction[] = []
  private readonly redoStack: HistoryTransaction[] = []

  record(transaction: HistoryTransaction): void {
    this.undoStack.push(transaction)
    this.redoStack.length = 0
  }

  takeUndo(): HistoryTransaction | undefined {
    const transaction = this.undoStack.pop()
    if (transaction) this.redoStack.push(transaction)
    return transaction
  }

  takeRedo(): HistoryTransaction | undefined {
    const transaction = this.redoStack.pop()
    if (transaction) this.undoStack.push(transaction)
    return transaction
  }

  getState(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      entries: this.undoStack.map((transaction) => ({
        label: transaction.label,
      })),
      currentIndex: this.undoStack.length - 1,
    }
  }
}

