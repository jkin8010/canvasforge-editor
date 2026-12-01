import type { EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import {
  createCropPatches,
  normalizeCropRect,
  type CropCanvasSize,
  type CropRect,
} from './crop-document.js'

/**
 * CUT-07-TRIM-01：非破坏 Trim 元数据。
 *
 * 设计：
 * - Trim 只写入 `document.extensionData['canvasforge.trim']`，**不改** canvas 尺寸/图层
 *   transform/size/资产/蒙版；因此随时可清除（恢复未裁剪）且不破坏原始资源；
 * - 坐标使用与 Crop 相同的契约取整/裁剪口径；原地（==整幅画布）或无效矩形不写入；
 * - Trim **不重映射**文档级选区覆盖度（选区资产仍按完整画布尺寸保存）：
 *   导出不包含选区，所以导出无需裁剪选区；Mask 属于图层资产空间，不受 Trim 影响；
 * - 导出时按 Trim 裁剪合成 RGBA（`cropRgbaImage`），IHDR = Trim 尺寸；
 * - 「应用为裁切」复用破坏式 Crop 的补丁（`createConvertTrimPatches`：裁切 + 移除 Trim
 *   元数据，一次 applyPatches = 一笔 History）。
 */
export const TRIM_EXTENSION_KEY = 'canvasforge.trim'

export type TrimRect = CropRect

export interface TrimPatchesResult {
  readonly applied: boolean
  readonly reason?: 'invalid' | 'in-place' | 'missing'
  readonly patches: readonly DocumentPatch[]
  readonly rect?: TrimRect
}

function storedTrim(document: EditorDocument): unknown {
  const extensionData = document.extensionData as Record<string, unknown> | undefined
  return extensionData?.[TRIM_EXTENSION_KEY]
}

function hasOwnTrim(document: EditorDocument): boolean {
  const extensionData = document.extensionData as Record<string, unknown> | undefined
  return Boolean(extensionData) && Object.prototype.hasOwnProperty.call(extensionData, TRIM_EXTENSION_KEY)
}

/** 读取并规范化已保存的 Trim；缺失/非法/原地（整幅）⇒ undefined。 */
export function readTrim(document: EditorDocument): TrimRect | undefined {
  const raw = storedTrim(document)
  if (!raw || typeof raw !== 'object') return undefined
  const candidate = raw as Record<string, unknown>
  const rect: CropRect = {
    x: Number(candidate.x),
    y: Number(candidate.y),
    width: Number(candidate.width),
    height: Number(candidate.height),
  }
  if (![rect.x, rect.y, rect.width, rect.height].every((value) => Number.isFinite(value))) return undefined
  const normalized = normalizeCropRect(rect, { width: document.canvas.width, height: document.canvas.height })
  if (!normalized) return undefined
  if (
    normalized.x === 0
    && normalized.y === 0
    && normalized.width === document.canvas.width
    && normalized.height === document.canvas.height
  ) {
    return undefined
  }
  return normalized
}

function writeTrimPatch(document: EditorDocument, rect: TrimRect): DocumentPatch {
  const extensionData = document.extensionData as Record<string, unknown> | undefined
  if (!extensionData) {
    return { op: 'add', path: ['extensionData'], value: { [TRIM_EXTENSION_KEY]: rect } }
  }
  return {
    op: hasOwnTrim(document) ? 'replace' : 'add',
    path: ['extensionData', TRIM_EXTENSION_KEY],
    value: rect,
  }
}

/**
 * 清除 Trim 的补丁：**replace extensionData**（去掉 canvasforge.trim）而不是 remove 根字段。
 * History 的逆补丁对"删除整个 extensionData"无法可靠还原对象值；replace 可逆且保持
 * 文档形状稳定（空对象仍保留）。
 */
function clearTrimPatch(document: EditorDocument): DocumentPatch {
  const extensionData = document.extensionData as Record<string, unknown>
  const next: Record<string, unknown> = { ...extensionData }
  delete next[TRIM_EXTENSION_KEY]
  return { op: 'replace', path: ['extensionData'], value: next }
}

/** 构造「写入/更新 Trim 元数据」的补丁集（调用方一次 applyPatches = 一笔 History）。 */
export function createTrimPatches(document: EditorDocument, rect: CropRect): TrimPatchesResult {
  const normalized = normalizeCropRect(rect, { width: document.canvas.width, height: document.canvas.height })
  if (!normalized) return { applied: false, reason: 'invalid', patches: [] }
  if (
    normalized.x === 0
    && normalized.y === 0
    && normalized.width === document.canvas.width
    && normalized.height === document.canvas.height
  ) {
    return { applied: false, reason: 'in-place', patches: [] }
  }
  return { applied: true, rect: normalized, patches: [writeTrimPatch(document, normalized)] }
}

/** 构造「清除 Trim 元数据（恢复未裁剪）」的补丁集；没有元数据 ⇒ applied:false。 */
export function createClearTrimPatches(document: EditorDocument): TrimPatchesResult {
  if (!hasOwnTrim(document)) return { applied: false, reason: 'missing', patches: [] }
  return { applied: true, patches: [clearTrimPatch(document)] }
}

/**
 * 构造「应用为裁切（破坏式 Crop）」的补丁集：裁切 + 移除 Trim 元数据，
 * 一次 applyPatches = 一笔 History；裁切后 canvas 尺寸 = Trim 尺寸。
 */
export function createConvertTrimPatches(
  document: EditorDocument,
  rect?: CropRect,
): TrimPatchesResult & { readonly canvas?: CropCanvasSize } {
  const trim = rect ? normalizeCropRect(rect, { width: document.canvas.width, height: document.canvas.height }) : readTrim(document)
  if (!trim) return { applied: false, reason: 'invalid', patches: [] }
  const crop = createCropPatches(document, trim)
  if (!crop.applied) return { applied: false, reason: crop.reason ?? 'invalid', patches: [] }
  const patches: DocumentPatch[] = [...crop.patches as DocumentPatch[]]
  if (hasOwnTrim(document)) patches.push(clearTrimPatch(document))
  return { applied: true, rect: crop.rect, canvas: crop.canvas, patches }
}
