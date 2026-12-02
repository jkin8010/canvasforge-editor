import type { EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import { applyAffine2D, layerLocalMatrix } from '../../core/layers/mask-projection.js'

/**
 * E5-PNGTRIM-01：把 Rust `trim_png_bounds` 结果映射到图像图层的补丁。
 *
 * - 仅 image 且无蒙版可 trim（mask ⇒ masked、非 image ⇒ unsupported）；
 * - bounds 全图 ⇒ in-place（不产生 History）；empty ⇒ 结构化失败；
 * - 坐标映射：sx = layer.size.width / asset.width、sy 同理；
 *   transform.x += bounds.x * sx * |scaleX| * flip 方向符号；y 同理；
 *   layer.size = bounds 尺寸 * 比例；assetId 换新资产，**原资产保留**。
 * - 所有改动合并为一组补丁（调用方一次 applyPatches = 一笔 History）。
 */
export interface TrimPngBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface TrimPngLayerInput {
  readonly bounds: TrimPngBounds
  readonly original: { readonly width: number; readonly height: number }
  readonly empty?: boolean
  /** Rust 裁切后的 PNG 资产（UI 负责转 data URL）。 */
  readonly asset: {
    readonly dataUrl: string
    readonly width: number
    readonly height: number
    readonly mimeType?: string
  }
}

export type TrimPngLayerFailureReason = 'unsupported' | 'masked' | 'in-place' | 'empty' | 'missing-asset' | 'invalid-bounds'

export interface TrimPngLayerPatchResult {
  readonly applied: true
  readonly patches: readonly DocumentPatch[]
  readonly layerId: string
  readonly assetId: string
  readonly bounds: TrimPngBounds
}

export interface TrimPngLayerFailure {
  readonly applied: false
  readonly reason: TrimPngLayerFailureReason
  readonly patches: readonly DocumentPatch[]
}

export type TrimPngLayerResult = TrimPngLayerPatchResult | TrimPngLayerFailure

export function createTrimLayerPatches(
  document: EditorDocument,
  layerId: string,
  trim: TrimPngLayerInput,
  newAssetId: string,
): TrimPngLayerResult {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return { applied: false, reason: 'unsupported', patches: [] }
  if (layer.mask) return { applied: false, reason: 'masked', patches: [] }
  if (trim.empty) return { applied: false, reason: 'empty', patches: [] }
  const asset = document.assets[layer.assetId]
  if (!asset) return { applied: false, reason: 'missing-asset', patches: [] }
  const { bounds, original } = trim
  if (
    !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)
    || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)
    || !Number.isFinite(original.width) || !Number.isFinite(original.height)
    || bounds.width <= 0 || bounds.height <= 0
    || original.width <= 0 || original.height <= 0
    || bounds.x < 0 || bounds.y < 0
    || bounds.x + bounds.width > original.width
    || bounds.y + bounds.height > original.height
  ) {
    return { applied: false, reason: 'invalid-bounds', patches: [] }
  }
  if (bounds.x === 0 && bounds.y === 0 && bounds.width === original.width && bounds.height === original.height) {
    return { applied: false, reason: 'in-place', patches: [] }
  }
  const assetWidth = asset.width && asset.width > 0 ? asset.width : original.width
  const assetHeight = asset.height && asset.height > 0 ? asset.height : original.height
  if (assetWidth <= 0 || assetHeight <= 0) return { applied: false, reason: 'unsupported', patches: [] }
  const sx = layer.size.width / assetWidth
  const sy = layer.size.height / assetHeight
  const scaleX = Number.isFinite(layer.transform.scaleX) ? layer.transform.scaleX || 1 : 1
  const scaleY = Number.isFinite(layer.transform.scaleY) ? layer.transform.scaleY || 1 : 1
  // E5-PNGTRIM-ROTATION：先生成**图层局部**的裁切偏移，再经图层矩阵（R·K·S，
  // 与采样/渲染同一口径）映射到文档空间增量；否则旋转/斜切图层的 x/y 会错位。
  // flip 与负数 scale 共同决定局部方向：矩阵已含 flip 符号，这里补负数 scale 的符号。
  const signX = Math.sign(scaleX) || 1
  const signY = Math.sign(scaleY) || 1
  const matrix = layerLocalMatrix(layer)
  const origin = applyAffine2D(matrix, 0, 0)
  const mapped = applyAffine2D(matrix, bounds.x * sx * signX, bounds.y * sy * signY)
  const nextX = layer.transform.x + mapped.x - origin.x
  const nextY = layer.transform.y + mapped.y - origin.y
  const patches: DocumentPatch[] = [
    {
      op: 'add',
      path: ['assets', newAssetId],
      value: {
        id: newAssetId,
        kind: 'image',
        mimeType: trim.asset.mimeType ?? 'image/png',
        source: { kind: 'data', data: trim.asset.dataUrl },
        width: bounds.width,
        height: bounds.height,
      },
    },
    { op: 'replace', path: ['layers', layerId, 'assetId'], value: newAssetId },
    {
      op: 'replace',
      path: ['layers', layerId, 'size'],
      value: { width: bounds.width * sx, height: bounds.height * sy },
    },
    { op: 'replace', path: ['layers', layerId, 'transform', 'x'], value: nextX },
    { op: 'replace', path: ['layers', layerId, 'transform', 'y'], value: nextY },
  ]
  return { applied: true, patches, layerId, assetId: newAssetId, bounds }
}
