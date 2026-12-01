import type { EditorDocument } from '../../core/index.js'
import {
  combineSelectionRasters,
  createSelectionRaster,
  type SelectionRaster,
} from '../../core/selection/index.js'
import { createSelectionMaskPatches } from '../../core/document/mask-types.js'
import type { DocumentPatch } from '../../engine/types.js'
import { maskSelectionAssetId, resampleDocumentCoverageToLayerSpace } from './selection-mask-confirm.js'

/**
 * CUT-06：Selection ↔ Mask 的纯逻辑（不依赖 React/DOM，便于 golden 单测）。
 *
 * ## 四种 Application 模式（冻结）
 * - `new`：目标图层**没有蒙版**时新建；有蒙版会返回 error（UI 应改选其它模式）。
 * - `replace`：用选区覆盖度**替换**现有蒙版（不做任何 refine）。
 * - `add` / `subtract` / `intersect`：与现有蒙版按冻结契约
 *   `combineSelectionRasters(operation, existing, incoming)` 组合。
 *
 * ## 坐标空间（冻结）
 * 输入一律是**选区当前作用域空间**的覆盖度；写蒙版前统一转换到**蒙版资产像素空间**：
 * - 尺寸已等于蒙版资产 ⇒ 原样使用（例如 mask 作用域选区）；
 * - 尺寸等于文档画布（content 作用域文档级选区）⇒ 用冻结契约反向采样
 *   （`resampleDocumentCoverageToLayerSpace`）；
 * - 其它尺寸 ⇒ error（不做隐式缩放）。
 *
 * ## 软边只作用一次（冻结）
 * 选区覆盖度在进入本模块**之前**已经过 refine（smooth/expand/feather 在 draft 管线里做过一次），
 * 因此这里只做**逐字节搬运/组合**：绝不再次调用 refine，也**不**把 refine 参数写进
 * `mask.refinement`（否则 processor 会在渲染时二次羽化）。
 */
export type SelectionToMaskMode = 'new' | 'replace' | 'add' | 'subtract' | 'intersect'
export type SelectionFill = 'black' | 'white'

export const SELECTION_TO_MASK_MODES: readonly SelectionToMaskMode[] = ['new', 'replace', 'add', 'subtract', 'intersect']

export function selectionFillValue(fill: SelectionFill): number {
  return fill === 'white' ? 255 : 0
}

/** 全选覆盖度（当前作用域尺寸）。 */
export function selectAllCoverage(width: number, height: number): SelectionRaster {
  const raster = createSelectionRaster(width, height)
  raster.coverage.fill(255)
  return raster
}

/** 空覆盖度（当前作用域尺寸）。 */
export function emptyCoverage(width: number, height: number): SelectionRaster {
  return createSelectionRaster(width, height)
}

/** 反选：`255 - v`（空选区反选 = 全选）。 */
export function invertCoverage(raster: SelectionRaster): SelectionRaster {
  const output = createSelectionRaster(raster.width, raster.height)
  for (let index = 0; index < raster.coverage.length; index += 1) {
    output.coverage[index] = 255 - raster.coverage[index]!
  }
  return output
}

/** 选区覆盖度 + 有效范围尺寸 ⇒ 蒙版资产像素空间的覆盖度。 */
export function resolveMaskSpaceCoverage(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly maskAssetId: string
  readonly selection: SelectionRaster
}): { readonly coverage: SelectionRaster; readonly error?: string } {
  const { document, layerId, maskAssetId, selection } = input
  const asset = document.assets[maskAssetId]
  const layer = document.layers[layerId]
  if (!asset?.width || !asset?.height || !layer) return { coverage: emptyCoverage(1, 1), error: `Mask target is missing: ${layerId}` }
  if (selection.width === asset.width && selection.height === asset.height) return { coverage: selection }
  const documentWidth = document.canvas.width
  const documentHeight = document.canvas.height
  if (selection.width === documentWidth && selection.height === documentHeight) {
    try {
      const resampled = resampleDocumentCoverageToLayerSpace({ document, layerId, assetId: maskAssetId, coverage: selection })
      if (!resampled) return { coverage: emptyCoverage(asset.width, asset.height), error: 'Mask space resample failed' }
      return { coverage: resampled }
    } catch (error) {
      return { coverage: emptyCoverage(asset.width, asset.height), error: error instanceof Error ? error.message : 'Mask space resample failed' }
    }
  }
  return { coverage: emptyCoverage(asset.width, asset.height), error: 'Selection raster is in an unsupported coordinate space' }
}

/** 现有蒙版覆盖度（解码后的灰度）与选区在蒙版空间的组合（冻结语义）。 */
export function combineMaskWithSelection(input: {
  readonly existing: SelectionRaster | undefined
  readonly incoming: SelectionRaster
  readonly mode: SelectionToMaskMode
}): { readonly coverage: SelectionRaster; readonly error?: string } {
  const { existing, incoming, mode } = input
  if (mode === 'new') {
    if (existing) return { coverage: incoming, error: 'Layer already has a mask' }
    return { coverage: incoming }
  }
  if (!existing) return { coverage: incoming, error: 'Layer does not have a mask' }
  if (mode === 'replace') return { coverage: incoming }
  if (existing.width !== incoming.width || existing.height !== incoming.height) {
    return { coverage: incoming, error: 'Existing mask and selection dimensions differ' }
  }
  if (mode === 'add') return { coverage: combineSelectionRasters('add', existing, incoming) }
  if (mode === 'subtract') return { coverage: combineSelectionRasters('subtract', existing, incoming) }
  return { coverage: combineSelectionRasters('intersect', existing, incoming) }
}

export interface SelectionToMaskPayload {
  readonly assetId: string
  /** 合并后覆盖度的选区资产补丁（`assets/<id>`，已存在则 replace）。 */
  readonly assetPatch: DocumentPatch
  /** 蒙版补丁（新建 = attach；已有蒙版 = 替换 assetId/revision）。 */
  readonly maskPatches: readonly DocumentPatch[]
  readonly definition: { readonly kind: 'raster'; readonly assetId: string; readonly width: number; readonly height: number }
  /** 最终写入蒙版的覆盖度（= PNG 的数据源；单测用它锁定"只作用一次"）。 */
  readonly combined: SelectionRaster
  readonly mode: SelectionToMaskMode
  readonly error?: string
}

/**
 * 生成 Selection → Mask 的**单次** applyPatches 载荷。
 * `encode` 由调用方注入（canvas → grayscale PNG data URL），便于纯单测断言结构。
 */
export function createSelectionToMaskPayload(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly selection: SelectionRaster
  readonly existingMaskCoverage?: SelectionRaster
  readonly mode: SelectionToMaskMode
  readonly encode: (coverage: SelectionRaster) => string
}): SelectionToMaskPayload {
  const { document, layerId, selection, existingMaskCoverage, mode, encode } = input
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') {
    return { assetId: '', assetPatch: { op: 'add', path: ['assets'], value: {} }, maskPatches: [], combined: emptyCoverage(1, 1), definition: { kind: 'raster', assetId: '', width: 1, height: 1 }, mode, error: `Mask target is not an image layer: ${layerId}` }
  }
  const hasMask = Boolean(layer.mask?.assetId)
  if (mode === 'new' && hasMask) {
    return { assetId: '', assetPatch: { op: 'add', path: ['assets'], value: {} }, maskPatches: [], combined: emptyCoverage(1, 1), definition: { kind: 'raster', assetId: '', width: 1, height: 1 }, mode, error: 'Layer already has a mask' }
  }
  if (mode !== 'new' && !hasMask) {
    return { assetId: '', assetPatch: { op: 'add', path: ['assets'], value: {} }, maskPatches: [], combined: emptyCoverage(1, 1), definition: { kind: 'raster', assetId: '', width: 1, height: 1 }, mode, error: 'Layer does not have a mask' }
  }
  const maskAssetId = layer.mask?.assetId ?? layer.assetId
  const resolved = resolveMaskSpaceCoverage({ document, layerId, maskAssetId, selection })
  if (resolved.error) {
    return { assetId: '', assetPatch: { op: 'add', path: ['assets'], value: {} }, maskPatches: [], combined: resolved.coverage, definition: { kind: 'raster', assetId: '', width: resolved.coverage.width, height: resolved.coverage.height }, mode, error: resolved.error }
  }
  const combinedResult = combineMaskWithSelection({
    existing: existingMaskCoverage,
    incoming: resolved.coverage,
    mode,
  })
  if (combinedResult.error) {
    return { assetId: '', assetPatch: { op: 'add', path: ['assets'], value: {} }, maskPatches: [], combined: combinedResult.coverage, definition: { kind: 'raster', assetId: '', width: combinedResult.coverage.width, height: combinedResult.coverage.height }, mode, error: combinedResult.error }
  }
  const combined = combinedResult.coverage
  const assetId = maskSelectionAssetId(layerId)
  const asset = {
    id: assetId,
    kind: 'image' as const,
    mimeType: 'image/png',
    source: { kind: 'data' as const, data: encode(combined) },
    width: combined.width,
    height: combined.height,
  }
  const assetPatch: DocumentPatch = document.assets[assetId]
    ? { op: 'replace', path: ['assets', assetId], value: asset }
    : { op: 'add', path: ['assets', assetId], value: asset }
  const definition = { kind: 'raster' as const, assetId, width: combined.width, height: combined.height }
  let maskPatches: DocumentPatch[]
  if (!hasMask) {
    // 新建：复用核心 attach 语义（要求资产已在文档里 ⇒ 用"已合入"的文档视图做纯校验）。
    const documentWithAsset: EditorDocument = { ...document, assets: { ...document.assets, [assetId]: asset } }
    const result = createSelectionMaskPatches(documentWithAsset, layerId, { definition }, { origin: 'human', algorithm: 'selection-rasterize' })
    if (result.error || result.patches.length === 0) {
      return { assetId, assetPatch, maskPatches: [], combined, definition, mode, error: result.error ?? 'Mask attach produced no patches' }
    }
    maskPatches = result.patches
  } else {
    // 已有蒙版：替换像素资产与 revision（不写 refinement ⇒ 边缘不会二次羽化）。
    const revisionId = `${assetId}:${mode}:revision`
    maskPatches = [
      { op: 'replace', path: ['layers', layerId, 'mask', 'assetId'], value: assetId },
      { op: 'replace', path: ['layers', layerId, 'mask', 'revision'], value: { id: revisionId, origin: 'human', sourceRevision: `${assetId}:source` } },
    ]
  }
  return { assetId, assetPatch, maskPatches, combined, definition, mode }
}

/** 黑白填充（mask 作用域）：选区内填 0/255，选区外保留现有蒙版。 */
export function fillMaskCoverage(input: {
  readonly existing: SelectionRaster | undefined
  readonly selection: SelectionRaster
  readonly fill: SelectionFill
}): { readonly coverage: SelectionRaster; readonly error?: string } {
  const { existing, selection, fill } = input
  const value = selectionFillValue(fill)
  const width = selection.width
  const height = selection.height
  if (existing && (existing.width !== width || existing.height !== height)) {
    return { coverage: selection, error: 'Existing mask and selection dimensions differ' }
  }
  const output = createSelectionRaster(width, height)
  for (let index = 0; index < selection.coverage.length; index += 1) {
    const inside = selection.coverage[index]! > 0
    output.coverage[index] = inside ? value : (existing ? existing.coverage[index]! : 0)
  }
  return { coverage: output }
}

/** 黑白填充（content 作用域）：生成灰度选区资产覆盖度（选区内 = 填充值，选区外 = 0）。 */
export function fillSelectionAssetCoverage(input: {
  readonly selection: SelectionRaster
  readonly fill: SelectionFill
}): SelectionRaster {
  const value = selectionFillValue(input.fill)
  const output = createSelectionRaster(input.selection.width, input.selection.height)
  for (let index = 0; index < input.selection.coverage.length; index += 1) {
    output.coverage[index] = input.selection.coverage[index]! > 0 ? value : 0
  }
  return output
}
