import type { EditorDocument } from '../../core/index.js'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import {
  combineSelectionRasters,
  type SelectionDefinition,
  type SelectionRaster,
} from '../../core/selection/index.js'
import { createCoverageFromPixels, decodeSelectionPixels } from '../selection/selection-coverage-source.js'
import { coverageToPngDataUrl } from '../selection/selection-overlay-geometry.js'

/**
 * CUT-07-FILL-01 / FILL-COMPOSITE：把**活动选区定义**物化为填充用的覆盖度快照。
 *
 * 活动选区可能是 `raster`（已确认选区资产），也可能是图层操作产生的 `composite`
 * 布尔表达式（`left ∘ operation right`）；Fill 不能只认 raster 资产，否则组合选区会
 * 被判为"有活动选区但无资产"。这里在浏览器侧解码叶子覆盖度、按契约运算合并，再编码为
 * 一张独立的快照 data URL（不修改文档，也不依赖 Rust/WASM；合并使用核心纯函数，与
 * Rust `selection-combine` 语义一致）。
 */

export interface FillSelectionBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface FillSelectionSnapshot {
  /** 已裁剪到 bounds 的 mask PNG。 */
  readonly dataUrl: string
  /** mask 尺寸= bounds 宽高。 */
  readonly width: number
  readonly height: number
  /** coverage>0 的最小包围盒（文档像素）。 */
  readonly bounds: FillSelectionBounds
}

export type FillSelectionFailure = 'missing-asset' | 'unsupported-vector' | 'invalid' | 'empty-selection'

export interface FillSelectionDeps {
  /** 资产 → 覆盖度；默认浏览器 fetch + ImageBitmap 解码。 */
  readonly decodeAsset?: (asset: NonNullable<EditorDocument['assets'][string]>) => Promise<SelectionRaster | undefined>
  /** 覆盖度 → PNG data URL；默认浏览器 canvas 编码。 */
  readonly encodeRaster?: (raster: SelectionRaster) => string
}

export interface FillSelectionResolveResult {
  readonly snapshot?: FillSelectionSnapshot
  readonly failure?: FillSelectionFailure
}

async function decodeAssetByDefault(asset: NonNullable<EditorDocument['assets'][string]>): Promise<SelectionRaster | undefined> {
  const url = resolveDocumentAssetUrl(asset)
  if (!url) return undefined
  try {
    const response = await fetch(url)
    if (!response.ok) return undefined
    const pixels = await decodeSelectionPixels(await response.blob())
    return createCoverageFromPixels(pixels)
  } catch {
    return undefined
  }
}

/** coverage>0 像素的最小包围盒；空 coverage 返回 undefined。 */
export function selectionRasterBounds(raster: SelectionRaster): FillSelectionBounds | undefined {
  let minX = raster.width
  let minY = raster.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      if (raster.coverage[y * raster.width + x]! === 0) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < minX || maxY < minY) return undefined
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/** 裁剪 coverage 到 bounds（mask 资产尺寸 = bbox）。 */
export function cropSelectionRaster(raster: SelectionRaster, bounds: FillSelectionBounds): SelectionRaster {
  const coverage = new Uint8Array(bounds.width * bounds.height)
  for (let y = 0; y < bounds.height; y += 1) {
    const sourceY = bounds.y + y
    if (sourceY < 0 || sourceY >= raster.height) continue
    for (let x = 0; x < bounds.width; x += 1) {
      const sourceX = bounds.x + x
      if (sourceX < 0 || sourceX >= raster.width) continue
      coverage[y * bounds.width + x] = raster.coverage[sourceY * raster.width + sourceX]!
    }
  }
  return { width: bounds.width, height: bounds.height, coverage }
}

/** 最近邻缩放到目标尺寸（只在定义尺寸与画布不一致时使用；覆盖度是离散灰度，最近邻不引入新值）。 */
function resizeRasterNearest(raster: SelectionRaster, width: number, height: number): SelectionRaster {
  if (raster.width === width && raster.height === height) return raster
  const coverage = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(raster.height - 1, Math.floor((y * raster.height) / height))
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(raster.width - 1, Math.floor((x * raster.width) / width))
      coverage[y * width + x] = raster.coverage[sourceY * raster.width + sourceX]!
    }
  }
  return { width, height, coverage }
}

export async function resolveFillSelectionSnapshot(
  input: {
    readonly definition?: SelectionDefinition
    readonly document: EditorDocument
  },
  deps: FillSelectionDeps = {},
): Promise<FillSelectionResolveResult> {
  const definition = input.definition
  if (!definition) return {}
  const decodeAsset = deps.decodeAsset ?? decodeAssetByDefault
  const canvasWidth = Math.max(1, Math.round(input.document.canvas.width))
  const canvasHeight = Math.max(1, Math.round(input.document.canvas.height))

  const toRaster = async (node: SelectionDefinition): Promise<SelectionRaster | FillSelectionFailure> => {
    if (node.kind === 'vector') return 'unsupported-vector'
    if (node.kind === 'composite') {
      const left = await toRaster(node.left)
      const right = await toRaster(node.right)
      if (typeof left === 'string') return left
      if (typeof right === 'string') return right
      const normalizedRight = right.width === left.width && right.height === left.height
        ? right
        : resizeRasterNearest(right, left.width, left.height)
      return combineSelectionRasters(node.operation, left, normalizedRight)
    }
    const asset = input.document.assets[node.assetId]
    if (!asset) return 'missing-asset'
    const raster = await decodeAsset(asset)
    if (!raster) return 'missing-asset'
    return raster
  }

  const raster = await toRaster(definition)
  if (typeof raster === 'string') return { failure: raster }
  const normalized = resizeRasterNearest(raster, canvasWidth, canvasHeight)
  return snapshotFromCoverage(normalized, deps)
}

/** FILL-BOUNDS-01：draft coverage（未 Confirm）也走同一 bbox/裁剪路径。 */
export async function resolveFillSelectionSnapshotFromCoverage(
  coverage: SelectionRaster,
  _document: EditorDocument,
  deps: FillSelectionDeps = {},
): Promise<FillSelectionResolveResult> {
  return snapshotFromCoverage(coverage, deps)
}

async function snapshotFromCoverage(raster: SelectionRaster, deps: FillSelectionDeps): Promise<FillSelectionResolveResult> {
  const encodeRaster = deps.encodeRaster ?? coverageToPngDataUrl
  const bounds = selectionRasterBounds(raster)
  if (!bounds) return { failure: 'empty-selection' }
  const cropped = cropSelectionRaster(raster, bounds)
  try {
    const dataUrl = encodeRaster(cropped)
    if (!dataUrl) return { failure: 'invalid' }
    return { snapshot: { dataUrl, width: bounds.width, height: bounds.height, bounds } }
  } catch {
    return { failure: 'invalid' }
  }
}