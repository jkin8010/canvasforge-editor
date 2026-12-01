import { createSelectionRaster, type SelectionRaster } from '../../core/selection/index.js'
import type { EditorDocument } from '../../core/index.js'
import {
  createSelectionPixelSpace,
  documentPointToSelectionPixel,
} from '../../core/selection/selection-coordinates.js'
import {
  DOCUMENT_SCOPE_LAYER_ID,
  MIN_MARQUEE_SOURCE_PIXELS,
  clampSourceRect,
  rasterizeMarqueeCoverage,
  type DocumentRect,
  type MarqueeShape,
  type SourcePixelRect,
} from './selection-marquee.js'

/**
 * 文档级选区空间（SEL-DOC-01，产品决策 2026-10-20）。
 *
 * 选区不再是"图层资产像素空间"，而是**文档空间 1:1**：
 * - 覆盖度栅格 = `document.canvas.width × document.canvas.height`（1 文档像素 = 1 栅格像素）；
 * - 可以在整张画布任意位置绘制（图片之外也行），**不要求先选中图层**；
 * - 因此所有图层框映射（`layer box` / 旋转斜切检查）都不再参与选区几何。
 *
 * 取整口径与冻结契约一致：`sign(x) · round(|x|)`（负值向远离 0 的方向取整），
 * 矩形换算后按 `round(x+w) - round(x)` 得到像素宽度；越界裁剪到文档边界。
 */

/** 文档级选区资产 id（Confirm 时写入 `document.assets`）。 */
export function documentSelectionAssetId(documentId: string): string {
  return `${documentId}:selection`
}

export { DOCUMENT_SCOPE_LAYER_ID }

export interface DocumentSelectionSpace {
  readonly width: number
  readonly height: number
}

/** 文档空间（1:1 文档像素）。 */
export function createDocumentSelectionSpace(document: {
  readonly canvas: { readonly width: number; readonly height: number }
}): DocumentSelectionSpace {
  const width = document.canvas.width
  const height = document.canvas.height
  if (!Number.isInteger(width) || width <= 0) throw new RangeError('Document width must be a positive integer')
  if (!Number.isInteger(height) || height <= 0) throw new RangeError('Document height must be a positive integer')
  return { width, height }
}

/** 契约口径的取整：`sign(x) · round(|x|)`。 */
export function roundDocumentPixel(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.sign(value) * Math.round(Math.abs(value))
}

/** 文档矩形 → 文档像素矩形（取整；可能越界，由 `clampDocumentPixelRect` 裁剪）。 */
export function documentRectToDocumentPixelRect(rect: DocumentRect): SourcePixelRect {
  const x = roundDocumentPixel(rect.x)
  const y = roundDocumentPixel(rect.y)
  const right = roundDocumentPixel(rect.x + rect.width)
  const bottom = roundDocumentPixel(rect.y + rect.height)
  return {
    x: Math.min(x, right),
    y: Math.min(y, bottom),
    width: Math.abs(right - x),
    height: Math.abs(bottom - y),
  }
}

/** 裁剪到文档边界；裁剪后小于 1 文档像素（含 0 面积）视为无效拖拽。 */
export function clampDocumentPixelRect(
  rect: SourcePixelRect,
  space: DocumentSelectionSpace,
): SourcePixelRect | undefined {
  const clamped = clampSourceRect(rect, { width: space.width, height: space.height })
  if (!clamped) return undefined
  if (clamped.width < MIN_MARQUEE_SOURCE_PIXELS || clamped.height < MIN_MARQUEE_SOURCE_PIXELS) return undefined
  return clamped
}

/** 文档像素矩形 → 覆盖度栅格（AA 单位 = 文档像素；越界裁剪到文档边界）。 */
export function rasterizeDocumentSelectionCoverage(
  shape: MarqueeShape,
  rect: SourcePixelRect,
  space: DocumentSelectionSpace,
): SelectionRaster | undefined {
  const clamped = clampDocumentPixelRect(rect, space)
  if (!clamped) return undefined
  return rasterizeMarqueeCoverage(shape, clamped, { width: space.width, height: space.height })
}

/**
 * 拖拽文档矩形 → 文档级覆盖度（Marquee 的完整栅格化链路）。
 * 极小/完全越界 ⇒ `undefined`（不产生预览输入，也不进 History）。
 */
export function documentSelectionCoverageForRect(
  document: { readonly canvas: { readonly width: number; readonly height: number } },
  shape: MarqueeShape,
  rect: DocumentRect,
): { readonly coverage: SelectionRaster; readonly pixelRect: SourcePixelRect } | undefined {
  const space = createDocumentSelectionSpace(document)
  const pixelRect = documentRectToDocumentPixelRect(rect)
  const coverage = rasterizeDocumentSelectionCoverage(shape, pixelRect, space)
  if (!coverage) return undefined
  return { coverage, pixelRect: clampDocumentPixelRect(pixelRect, space)! }
}

/** 空 base 栅格（文档空间）。 */
export function createEmptyDocumentSelectionBase(space: DocumentSelectionSpace): SelectionRaster {
  return createSelectionRaster(space.width, space.height)
}

/** 文档级选区资产（Confirm 写入 `document.assets`；灰度 PNG，尺寸 = 文档尺寸）。 */
export interface DocumentSelectionAsset {
  readonly id: string
  readonly kind: 'image'
  readonly mimeType: 'image/png'
  readonly source: { readonly kind: 'data'; readonly data: string }
  readonly width: number
  readonly height: number
}

/**
 * Confirm 的**纯**载荷构造（SEL-DOC-01）：把文档级覆盖度编码为灰度 PNG 的文档资产，
 * 并按"资产已存在则 replace、否则 add"的补丁语义产出**单条** patch（⇒ 主 History 一笔）。
 * 编码函数（canvas → data URL）由调用方注入，便于单测断言结构而不依赖 DOM。
 */
export function createDocumentSelectionConfirmPayload(input: {
  readonly document: { readonly id: string; readonly canvas: { readonly width: number; readonly height: number } }
  readonly coverage: { readonly width: number; readonly height: number }
  readonly dataUrl: string
  readonly assetExists: boolean
}): {
  readonly assetId: string
  readonly asset: DocumentSelectionAsset
  readonly definition: { readonly kind: 'raster'; readonly assetId: string; readonly width: number; readonly height: number }
  readonly patch: { readonly op: 'add' | 'replace'; readonly path: readonly string[]; readonly value: DocumentSelectionAsset }
} {
  const { document, coverage, dataUrl, assetExists } = input
  const assetId = documentSelectionAssetId(document.id)
  const asset: DocumentSelectionAsset = {
    id: assetId,
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: dataUrl },
    width: coverage.width,
    height: coverage.height,
  }
  const definition = { kind: 'raster' as const, assetId, width: coverage.width, height: coverage.height }
  // `applyDocumentPatches` 对缺失路径的 replace 会抛错 ⇒ 已存在用 replace，否则 add。
  const patch = {
    op: assetExists ? 'replace' as const : 'add' as const,
    path: ['assets', assetId] as const,
    value: asset,
  }
  return { assetId, asset, definition, patch }
}

/**
 * 图层（或蒙版）空间的覆盖度 → **文档空间**覆盖度（SEL-DOC-01 恢复"选区来源 Phase A"用）。
 *
 * 来源覆盖度天然在图层资产像素空间（灰度/Alpha 逐像素）；content 作用域要求文档级选区
 * （1:1 文档像素），因此这里对每个文档像素中心反向采样：文档点 → 冻结契约的
 * `documentPointToSelectionPixel(space, point)` → 该图层像素的覆盖度。
 *
 * 越界（图层之外的文档像素）保持 0（选区不会因为来源图层小而扩到整张画布）。
 * 纯函数，便于对拍 bbox/质心（见单测）。
 */
export function resampleLayerCoverageToDocumentSpace(input: {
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
  const docSpace = createDocumentSelectionSpace(document)
  const raster = createSelectionRaster(docSpace.width, docSpace.height)
  for (let y = 0; y < docSpace.height; y += 1) {
    for (let x = 0; x < docSpace.width; x += 1) {
      // 文档像素中心 → 图层像素（契约的"点 → 像素"口径，越界会被夹到边缘像素）。
      const point = { x: x + 0.5, y: y + 0.5 }
      // 只采样落在图层框内的文档像素（框外的文档像素保持 0）。
      const spanX = layer.size.width * Math.abs(layer.transform.scaleX)
      const spanY = layer.size.height * Math.abs(layer.transform.scaleY)
      if (point.x < layer.transform.x || point.y < layer.transform.y
        || point.x >= layer.transform.x + spanX || point.y >= layer.transform.y + spanY) continue
      const pixel = documentPointToSelectionPixel(space, point)
      raster.coverage[y * docSpace.width + x] = coverage.coverage[pixel.y * coverage.width + pixel.x]!
    }
  }
  return raster
}
