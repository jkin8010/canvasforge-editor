import type { EditorDocument } from '../../core/index.js'
import {
  createSelectionPixelSpace,
  selectionPixelToDocumentPoint,
} from '../../core/selection/selection-coordinates.js'
import { clampSelectionCoverage, createSelectionRaster } from '../../core/selection/selection-coverage.js'
import { createSelectionMaskPatches } from '../../core/document/mask-types.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { SelectionRaster, SelectionState } from '../../core/selection/index.js'

/**
 * 蒙版级选区的 Confirm 载荷（SEL-DOC-01 rev3）。
 *
 * 编辑目标 = 蒙版缩略图时，选区像素空间就是该图层的**蒙版资产像素**；
 * Confirm 复用核心的 `createSelectionMaskPatches` 把覆盖度作为灰度 PNG 写入该图层蒙版。
 *
 * 纯函数：把"选区资产 + 蒙版补丁"合成为**一次** `applyPatches` 的载荷（⇒ 主 History 一笔），
 * 便于单测断言，不依赖 React/DOM。
 */
export interface MaskSelectionConfirmPayload {
  readonly assetId: string
  /** 选区栅格资产补丁（`assets/<id>`，已存在则 replace）。 */
  readonly assetPatch: DocumentPatch
  /** 蒙版补丁（由核心 `createSelectionMaskPatches` 产出）。 */
  readonly maskPatches: readonly DocumentPatch[]
  readonly definition: SelectionState['definition']
  /** 核心拒绝时给出原因（调用方不得写入历史）。 */
  readonly error?: string
}

/** 蒙版级选区资产 id（每图层一份，与文档级 `${documentId}:selection` 互不覆盖）。 */
export function maskSelectionAssetId(layerId: string): string {
  return `${layerId}:mask-selection`
}

export function createMaskSelectionConfirmPayload(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly coverage: SelectionRaster
  readonly dataUrl: string
}): MaskSelectionConfirmPayload {
  const { document, layerId, coverage, dataUrl } = input
  const assetId = maskSelectionAssetId(layerId)
  const asset = {
    id: assetId,
    kind: 'image' as const,
    mimeType: 'image/png',
    source: { kind: 'data' as const, data: dataUrl },
    width: coverage.width,
    height: coverage.height,
  }
  const assetPatch: DocumentPatch = document.assets[assetId]
    ? { op: 'replace', path: ['assets', assetId], value: asset }
    : { op: 'add', path: ['assets', assetId], value: asset }
  const definition = {
    kind: 'raster' as const,
    assetId,
    width: coverage.width,
    height: coverage.height,
  }
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') {
    return { assetId, assetPatch, maskPatches: [], definition, error: `Mask selection target is not an image layer: ${layerId}` }
  }
  // 蒙版**已存在**（点击蒙版缩略图即该情形）⇒ 替换蒙版的像素资产与 revision（原蒙版资产保持不变以便追溯）。
  // 没有蒙版时退回核心的 `createSelectionMaskPatches`（attach 语义）。
  const maskPatches: DocumentPatch[] = layer.mask
    ? [
        { op: 'replace', path: ['layers', layerId, 'mask', 'assetId'], value: assetId },
        {
          op: 'replace',
          path: ['layers', layerId, 'mask', 'revision'],
          value: { id: `${assetId}:revision`, origin: 'human', sourceRevision: `${assetId}:source` },
        },
      ]
    : (() => {
        // 核心校验要求选区资产已在文档里 ⇒ 传入"已合入该资产"的文档视图（不落库）。
        const documentWithAsset: EditorDocument = {
          ...document,
          assets: { ...document.assets, [assetId]: asset },
        }
        const result = createSelectionMaskPatches(
          documentWithAsset,
          layerId,
          { definition },
          { origin: 'human', algorithm: 'selection-rasterize' },
        )
        if (result.error) return []
        return result.patches
      })()
  if (maskPatches.length === 0) {
    return { assetId, assetPatch, maskPatches: [], definition, error: 'Mask selection produced no patches' }
  }
  return { assetId, assetPatch, maskPatches, definition }
}

/**
 * 文档级覆盖度 → 图层（蒙版）资产像素空间的**重采样**（SEL-DOC-01，Selection→Mask 用）。
 *
 * 文档级选区栅格是"文档像素 1:1"，而图层蒙版是"图层资产像素 1:1"；两者尺寸/变换通常不同，
 * 直接把文档尺寸的资产当蒙版会被核心拒绝（尺寸必须与源图一致）。这里按冻结契约的坐标换算
 * （`selectionPixelToDocumentPoint`）逐像素反向采样：对图层资产的每个像素中心求出对应文档点，
 * 再读取文档级覆盖度（最近像素），得到图层空间的覆盖度栅格。
 */
export function resampleDocumentCoverageToLayerSpace(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly assetId: string
  readonly coverage: SelectionRaster
}): SelectionRaster | undefined {
  const { document, layerId, assetId, coverage } = input
  const layer = document.layers[layerId]
  const asset = document.assets[assetId]
  if (!layer || !asset?.width || !asset?.height) return undefined
  const space = createSelectionPixelSpace({
    assetWidth: asset.width,
    assetHeight: asset.height,
    layer: {
      x: layer.transform.x,
      y: layer.transform.y,
      width: layer.size.width,
      height: layer.size.height,
      scaleX: layer.transform.scaleX,
      scaleY: layer.transform.scaleY,
      flipX: layer.transform.flipX,
      flipY: layer.transform.flipY,
      rotation: layer.transform.rotation,
      skewX: layer.transform.skewX,
      skewY: layer.transform.skewY,
    },
  })
  const raster = createSelectionRaster(asset.width, asset.height)
  for (let y = 0; y < asset.height; y += 1) {
    for (let x = 0; x < asset.width; x += 1) {
      // 图层资产像素中心 → 文档点 → 文档像素（最近像素采样）。
      const point = selectionPixelToDocumentPoint(space, { x, y })
      // 像素中心：按 1 像素换算，契约的 selectionPixelToDocumentPoint 返回像素左上角文档坐标，
      // 因此中心 = 左上角 + 半个文档单位的换算（用 1 像素矩形的宽高近似）。
      const rect = selectionPixelToDocumentPoint(space, { x, y })
      const nextRect = selectionPixelToDocumentPoint(space, { x: x + 1, y: y + 1 })
      const cx = (point.x + nextRect.x) / 2
      const cy = (point.y + nextRect.y) / 2
      // 点所在的文档像素 = floor（契约的"点 → 像素"口径）；中心点因此落在正确的像素里。
      const docX = Math.floor(cx)
      const docY = Math.floor(cy)
      if (docX < 0 || docY < 0 || docX >= coverage.width || docY >= coverage.height) continue
      raster.coverage[y * asset.width + x] = clampSelectionCoverage(coverage.coverage[docY * coverage.width + docX]!)
      void rect
    }
  }
  return raster
}
