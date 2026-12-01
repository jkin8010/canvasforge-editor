/**
 * 编辑目标（SEL-DOC-01 rev3，PS 式语义）。
 *
 * 选区的作用域**跟随编辑目标**：
 * - `content`：被编辑元素（图片/图形）⇒ 选区是**文档级**（整画布可画，1:1 文档像素，
 *   Confirm 写 `${documentId}:selection` 文档资产，**不生成图层蒙版**）；
 * - `mask`：该图层蒙版缩略图 ⇒ 选区**仅限该蒙版范围**（像素空间 = 蒙版资产像素，1:1，
 *   Confirm 写该图层蒙版）。
 *
 * 默认值：当前选中单个图层 ⇒ `content`；切换选中图层后回到默认 `content`。
 */

export type SelectionEditTargetKind = 'content' | 'mask'

export interface SelectionEditTarget {
  readonly layerId: string
  readonly kind: SelectionEditTargetKind
}

/** 选区作用域：文档级 / 蒙版级（与 `MarqueeDraftTarget.scope` 对应）。 */
export type SelectionScope = 'document' | 'mask'

/**
 * 解析当前生效的编辑目标。
 *
 * - 只有"恰好选中一个图层"时才存在编辑目标；
 * - 显式目标仅在**属于当前选中图层**时生效；否则回退为默认的 `content`
 *   （选中图层变化 ⇒ 自动回到元素缩略图语义，避免沿用上一次的蒙版目标）。
 */
export function resolveEditTarget(input: {
  readonly selection: readonly string[]
  readonly explicit: SelectionEditTarget | null
}): SelectionEditTarget | null {
  const { selection, explicit } = input
  if (selection.length !== 1) return null
  const layerId = selection[0]!
  if (explicit && explicit.layerId === layerId) return explicit
  return { layerId, kind: 'content' }
}

/** 编辑目标 → 选区作用域。 */
export function selectionScopeFor(target: SelectionEditTarget | null): SelectionScope {
  if (target?.kind === 'mask') return 'mask'
  return 'document'
}
