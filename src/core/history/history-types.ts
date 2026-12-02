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
  /** 连续合并键：同键且在合并窗口内的提交会并进这条 entry（见 history-manager.ts）。 */
  mergeKey?: string
  /** 上次合并/记录的时间戳（毫秒）；合并窗口以它为基准。 */
  committedAt?: number
  /** 该 entry 由几次提交合并而成；1 = 未合并。 */
  mergeCount?: number
  children?: readonly HistoryTransaction[]
}

