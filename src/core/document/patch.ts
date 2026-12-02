/**
 * 文档补丁的**唯一形状定义**。
 *
 * 原先住在 `engine/types.ts`，于是 `core` 的 command / history / transaction 都得反向 import
 * `engine`（最低层依赖上层）。补丁是文档模型的一部分，定义必须留在 core；
 * `engine/types.ts` 只是再导出一次，保持既有 import 路径不变。
 */

export type DocumentPathSegment = string | number

export type DocumentPatch =
  | {
      op: 'add' | 'replace'
      path: readonly DocumentPathSegment[]
      value: unknown
    }
  | {
      op: 'remove'
      path: readonly DocumentPathSegment[]
    }
