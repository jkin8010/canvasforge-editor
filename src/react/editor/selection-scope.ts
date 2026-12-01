import type { EditorDocument } from '../../core/index.js'
import type { SelectionEditTarget } from '../selection/selection-edit-target.js'

/**
 * 选区作用域的解析结果。
 *
 * `document` 是解析时的文档快照；调用方必须在同一 redux 里使用它，
 * 否则宽高与实际写入的资产可能不是一份。
 */
export interface ResolvedSelectionScope {
  readonly document: EditorDocument
  readonly isMaskScope: boolean
  readonly layerId: string | undefined
  readonly maskAssetId: string | undefined
  readonly width: number
  readonly height: number
}

/**
 * 解析当前可用的选区作用域。
 *
 * 这是选区可用性的**唯一**判定：选择命令、菜单门禁、快捷键都必须走它。
 * 早先菜单用了一份更弱的拷贝（只看 `mask !== undefined`），于是
 * "蒙版资产没有尺寸"时菜单是亮的、命令却返回 false，正是两边分叉的经典形态。
 *
 * mask 作用域要求：图层是 image、且有带宽高的蒙版/源资产；
 * 其余情况一律是文档级作用域（没有选中图层也是文档级，选区照样可用）。
 */
export function resolveSelectionScope(
  document: EditorDocument,
  target: SelectionEditTarget | null,
): ResolvedSelectionScope | undefined {
  if (target?.kind === 'mask') {
    const layer = document.layers[target.layerId]
    if (!layer || layer.type !== 'image') return undefined
    const maskAssetId = layer.mask?.assetId ?? layer.assetId
    const asset = document.assets[maskAssetId]
    if (!asset?.width || !asset?.height) return undefined
    return { document, isMaskScope: true, layerId: target.layerId, maskAssetId, width: asset.width, height: asset.height }
  }
  return {
    document,
    isMaskScope: false,
    layerId: undefined,
    maskAssetId: undefined,
    width: document.canvas.width,
    height: document.canvas.height,
  }
}
