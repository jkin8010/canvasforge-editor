import type { CommandContext } from '../commands/types.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { HistoryTransaction, HistoryTransactionKind, HistoryTransactionSource } from '../history/history-types.js'

export interface TransactionOptions {
  kind: HistoryTransactionKind
  source?: HistoryTransactionSource
  label: string
  id?: string
  baseRevision?: number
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
