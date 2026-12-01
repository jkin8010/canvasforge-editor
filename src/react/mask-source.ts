/** MASK-REFINE-01：Mask 来源（选区 / 当前图层 / 文档画布）→ 预览 + 羽化 + 一笔应用。 */
import type { EditorDocument } from '../core/index.js'
import { createSelectionRaster, type SelectionRaster } from '../core/selection/index.js'
import type { DocumentPatch } from '../engine/types.js'
import {
  combineMaskWithSelection,
  createSelectionToMaskPayload,
  type SelectionToMaskMode,
  type SelectionToMaskPayload,
} from './selection/selection-mask-operations.js'

export type MaskSourceKind = 'selection' | 'layer' | 'canvas'

export const MASK_SOURCE_KINDS: readonly MaskSourceKind[] = ['selection', 'layer', 'canvas']
export const MASK_FEATHER_MAX = 50

export function clampMaskFeather(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(MASK_FEATHER_MAX, Math.round(value)))
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
}

/** 覆盖率最近邻重采样（来源空间 → 目标 mask 空间）。 */
export function resizeMaskCoverage(source: SelectionRaster, width: number, height: number): SelectionRaster {
  if (source.width === width && source.height === height) return source
  const coverage = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height))
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width))
      coverage[y * width + x] = source.coverage[sourceY * source.width + sourceX]!
    }
  }
  return createSelectionRaster(width, height, coverage)
}

/**
 * 羽化：可分离 box blur（半径 0..50）。只作用于**来源覆盖度一次**；
 * 之后按 new/replace/add/subtract/intersect 与现有 mask 组合，不写 mask.refinement。
 */
export function featherMaskCoverage(source: SelectionRaster, radiusPx: number): SelectionRaster {
  const radius = clampMaskFeather(radiusPx)
  if (radius === 0 || source.width === 0 || source.height === 0) return source
  const { width, height } = source
  const horizontal = new Uint8Array(width * height)
  const window = radius * 2 + 1
  for (let y = 0; y < height; y += 1) {
    let sum = 0
    for (let offset = -radius; offset <= radius; offset += 1) {
      const x = Math.min(width - 1, Math.max(0, offset))
      sum += source.coverage[y * width + x]!
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[y * width + x] = clampByte(sum / window)
      const removeX = Math.min(width - 1, Math.max(0, x - radius))
      const addX = Math.min(width - 1, Math.max(0, x + radius + 1))
      sum += source.coverage[y * width + addX]! - source.coverage[y * width + removeX]!
    }
  }
  const output = new Uint8Array(width * height)
  for (let x = 0; x < width; x += 1) {
    let sum = 0
    for (let offset = -radius; offset <= radius; offset += 1) {
      const y = Math.min(height - 1, Math.max(0, offset))
      sum += horizontal[y * width + x]!
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = clampByte(sum / window)
      const removeY = Math.min(height - 1, Math.max(0, y - radius))
      const addY = Math.min(height - 1, Math.max(0, y + radius + 1))
      sum += horizontal[addY * width + x]! - horizontal[removeY * width + x]!
    }
  }
  return createSelectionRaster(width, height, output)
}

export function maskSourceLabelKey(source: MaskSourceKind): string {
  return `panel.canvasforge.builtin.masks.source.kind.${source}`
}

export function createMaskSourcePayload(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly source: SelectionRaster
  readonly existingMaskCoverage?: SelectionRaster
  readonly mode: SelectionToMaskMode
  readonly featherPx: number
  readonly encode: (coverage: SelectionRaster) => string
}): SelectionToMaskPayload & { readonly feathered: SelectionRaster; readonly combined: SelectionRaster } {
  const feathered = featherMaskCoverage(input.source, input.featherPx)
  const payload = createSelectionToMaskPayload({
    document: input.document,
    layerId: input.layerId,
    selection: feathered,
    existingMaskCoverage: input.existingMaskCoverage,
    mode: input.mode,
    encode: input.encode,
  })
  return { ...payload, feathered, combined: payload.combined }
}

export interface MaskSourcePreview {
  readonly feathered: SelectionRaster
  readonly combined: SelectionRaster
  readonly patches: readonly DocumentPatch[]
  readonly assetPatch: DocumentPatch
}

/** 纯预览：只计算组合覆盖度与补丁，不写文档。 */
export function previewMaskSource(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly source: SelectionRaster
  readonly existingMaskCoverage?: SelectionRaster
  readonly mode: SelectionToMaskMode
  readonly featherPx: number
  readonly encode: (coverage: SelectionRaster) => string
}): MaskSourcePreview & { readonly error?: string } {
  const payload = createMaskSourcePayload(input)
  return {
    feathered: payload.feathered,
    combined: payload.combined,
    patches: payload.maskPatches,
    assetPatch: payload.assetPatch,
    ...(payload.error ? { error: payload.error } : {}),
  }
}

/** 预览组合结果（用于 UI 缩略图；不写文档）。 */
export function combineMaskSourceForPreview(input: {
  readonly source: SelectionRaster
  readonly existing?: SelectionRaster
  readonly mode: SelectionToMaskMode
  readonly featherPx: number
}): { readonly coverage: SelectionRaster; readonly error?: string } {
  const feathered = featherMaskCoverage(input.source, input.featherPx)
  return combineMaskWithSelection({ existing: input.existing, incoming: feathered, mode: input.mode })
}
