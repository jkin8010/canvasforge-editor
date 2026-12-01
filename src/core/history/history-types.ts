import type { DocumentPatch } from '../../engine/types.js'

export type HistoryTransactionKind =
  | 'interaction'
  | 'command'
  | 'workflow'
  | 'ai-result'
  | 'import'

export type HistoryTransactionSource = 'user' | 'editor-agent' | 'system'

export interface HistoryTransaction {
  id: string
  kind: HistoryTransactionKind
  source: HistoryTransactionSource
  baseRevision: number
  committedRevision?: number
  label: string
  forwardPatches: readonly DocumentPatch[]
  reversePatches: readonly DocumentPatch[]
  affectedLayerIds: readonly string[]
  children?: readonly HistoryTransaction[]
}

