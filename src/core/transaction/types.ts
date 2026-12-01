import type { CommandContext } from '../commands/types.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { HistoryTransaction, HistoryTransactionKind, HistoryTransactionSource } from '../history/history-types.js'

export interface TransactionOptions {
  kind: HistoryTransactionKind
  source?: HistoryTransactionSource
  label: string
  id?: string
  baseRevision?: number
  /**
   * 连续合并键：同键且在线性连续、合并窗口内的下一次提交会并进同一条 entry。
   * 典型用法见 `docs/04-editor-architecture/command.md`「Command Merge」。
   */
  mergeKey?: string
}

export interface TransactionContext extends CommandContext {}

export interface OpenTransaction {
  options: Omit<TransactionOptions, 'id'> & {
    id: string
    source: HistoryTransactionSource
  }
  baseRevision: number
  forwardPatches: DocumentPatch[]
  reversePatches: DocumentPatch[]
}

export type CommittedTransaction = HistoryTransaction
