import type { EditorDocument } from '../../core/index.js'
import type { DocumentPathSegment } from '../../engine/types.js'
import { applyDocumentPatches } from '../../core/document/apply-document-patches.js'

/**
 * CUT-07 破坏式 Crop：裁切语义的纯函数（无 React / 引擎依赖）。
 *
 * 口径：
 * - 坐标取整使用契约口径 `sign(x) · round(|x|)`；
 * - 裁切矩形裁剪到文档画布内，宽高至少 1；
 * - 所有图层（**含组内子层**，`transform.x/y` 按文档空间书写）平移到新原点；
 * - 只改 canvas 尺寸、图层 transform 与 guides；不改 size/资产/蒙版；
 * - 原地裁切/完全越界 ⇒ `applied: false`，不产生任何补丁。
 */
export interface CropRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface CropCanvasSize {
  readonly width: number
  readonly height: number
}

export type CropApplyFailureReason = 'invalid' | 'in-place'

export interface CropPatchesResult {
  readonly applied: boolean
  readonly reason?: CropApplyFailureReason
  readonly patches: readonly DocumentPatchLike[]
  /** 规范化后的裁切矩形（`applied` 时给出）。 */
  readonly rect?: CropRect
  readonly canvas?: CropCanvasSize
}

/** 与 `DocumentPatch` 结构一致；本模块不依赖引擎类型，便于纯函数单测。 */
export interface DocumentPatchLike {
  readonly op: 'add' | 'replace' | 'remove'
  readonly path: readonly DocumentPathSegment[]
  readonly value?: unknown
}

/** 契约取整：`sign(x) · round(|x|)`；非有限数返回 undefined。 */
export function cropRound(value: number): number | undefined {
  if (!Number.isFinite(value)) return undefined
  const rounded = Math.floor(Math.abs(value) + 0.5)
  return value < 0 ? -rounded : rounded
}

/** 规范化裁切矩形：取整 → 裁剪到画布 → 宽高至少 1；无效返回 undefined。 */
export function normalizeCropRect(rect: CropRect, canvas: CropCanvasSize): CropRect | undefined {
  const x = cropRound(rect.x)
  const y = cropRound(rect.y)
  const width = cropRound(rect.width)
  const height = cropRound(rect.height)
  if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined
  if (width < 1 || height < 1) return undefined
  const left = Math.max(0, x)
  const top = Math.max(0, y)
  const right = Math.min(canvas.width, x + width)
  const bottom = Math.min(canvas.height, y + height)
  if (right - left < 1 || bottom - top < 1) return undefined
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * 构造裁切补丁集（调用方一次性 `applyPatches` ⇒ 主 History 恰好一笔）。
 * 原地裁切（矩形 == 整幅画布）⇒ `applied: false, reason: 'in-place'`。
 */
export function createCropPatches(document: EditorDocument, rect: CropRect): CropPatchesResult {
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
  const patches: DocumentPatchLike[] = []
  if (document.canvas.width !== normalized.width) {
    patches.push({ op: 'replace', path: ['canvas', 'width'], value: normalized.width })
  }
  if (document.canvas.height !== normalized.height) {
    patches.push({ op: 'replace', path: ['canvas', 'height'], value: normalized.height })
  }
  for (const layer of Object.values(document.layers)) {
    const dx = layer.transform.x - normalized.x
    const dy = layer.transform.y - normalized.y
    if (dx !== layer.transform.x) {
      patches.push({ op: 'replace', path: ['layers', layer.id, 'transform', 'x'], value: dx })
    }
    if (dy !== layer.transform.y) {
      patches.push({ op: 'replace', path: ['layers', layer.id, 'transform', 'y'], value: dy })
    }
  }
  if (document.guides.length > 0) {
    const guides = document.guides.flatMap((guide) => {
      const position = guide.position - (guide.orientation === 'vertical' ? normalized.x : normalized.y)
      const limit = guide.orientation === 'vertical' ? normalized.width : normalized.height
      if (position < 0 || position > limit) return []
      return position === guide.position ? [guide] : [{ ...guide, position }]
    })
    const changed = guides.length !== document.guides.length
      || guides.some((guide, index) => guide.position !== document.guides[index]?.position)
    if (changed) patches.push({ op: 'replace', path: ['guides'], value: guides })
  }
  return {
    applied: true,
    patches,
    rect: normalized,
    canvas: { width: normalized.width, height: normalized.height },
  }
}

/** 将裁切补丁应用到一个文档副本（单测/调用方可选使用；不触碰输入对象）。 */
export function cropDocument(document: EditorDocument, rect: CropRect): EditorDocument {
  const result = createCropPatches(document, rect)
  if (!result.applied) return document
  return applyDocumentPatches(document, result.patches as never)
}

/** 把一个点夹到画布内（绘制/移动的指针都可能跑到画布外）。 */
export function clampCropPoint(
  point: { readonly x: number; readonly y: number },
  canvas: CropCanvasSize,
): { readonly x: number; readonly y: number } {
  return {
    x: Math.max(0, Math.min(canvas.width, point.x)),
    y: Math.max(0, Math.min(canvas.height, point.y)),
  }
}

/** 判断一个文档点是否落在裁切框内（含边界；用于"框内拖拽 = 移动整个框"）。 */
export function isPointInCropRect(point: { readonly x: number; readonly y: number }, rect: CropRect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width
    && point.y >= rect.y && point.y <= rect.y + rect.height
}

/**
 * 移动整个裁切框（不改变宽高），并**夹取在画布内**：
 * `x ∈ [0, canvas.width - width]`、`y ∈ [0, canvas.height - height]`。
 * 宽高超过画布时退化为整幅（宽度/高度夹到画布尺寸）。
 */
export function moveCropRect(input: {
  readonly frame: CropRect
  readonly delta: { readonly x: number; readonly y: number }
  readonly canvas: CropCanvasSize
}): CropRect {
  const width = Math.max(1, Math.min(input.canvas.width, input.frame.width))
  const height = Math.max(1, Math.min(input.canvas.height, input.frame.height))
  const maxX = Math.max(0, input.canvas.width - width)
  const maxY = Math.max(0, input.canvas.height - height)
  return {
    x: Math.max(0, Math.min(maxX, input.frame.x + input.delta.x)),
    y: Math.max(0, Math.min(maxY, input.frame.y + input.delta.y)),
    width,
    height,
  }
}

/**
 * 把矩形调整为指定宽高比（**中心不动**，夹取在画布内）：切换比例锁定时用。
 * 以"主导边"决定另一边的尺寸（与 `resizeCropRect` 的角点吸附一致）。
 */
export function constrainCropRectToAspect(input: {
  readonly rect: CropRect
  readonly aspect: number
  readonly canvas: CropCanvasSize
}): CropRect {
  const { rect, canvas } = input
  const aspect = input.aspect
  if (!(aspect > 0)) return normalizeCropRect(rect, canvas) ?? { ...rect }
  let width = Math.max(1, rect.width)
  let height = Math.max(1, rect.height)
  if (width / aspect >= height) height = width / aspect
  else width = height * aspect
  // 等比缩小到画布内（**不能**只裁一边，否则比例被破坏）。
  const fit = Math.min(1, canvas.width / width, canvas.height / height)
  width = Math.max(1, width * fit)
  height = Math.max(1, height * fit)
  const centerX = rect.x + rect.width / 2
  const centerY = rect.y + rect.height / 2
  let left = centerX - width / 2
  let top = centerY - height / 2
  left = Math.max(0, Math.min(canvas.width - width, left))
  top = Math.max(0, Math.min(canvas.height - height, top))
  return normalizeCropRect({ x: left, y: top, width, height }, canvas)
    ?? { x: 0, y: 0, width: Math.min(canvas.width, Math.max(1, Math.round(width))), height: Math.min(canvas.height, Math.max(1, Math.round(height))) }
}

/**
 * 拖拽绘制时按比例约束（锚点 = 起始点，方向由指针决定）：保持锁定比例，并夹取在画布内。
 * `start` 必须已在画布内（viewport 已 clamp）。
 */
export function constrainCropDrawToAspect(input: {
  readonly start: { readonly x: number; readonly y: number }
  readonly current: { readonly x: number; readonly y: number }
  readonly aspect: number
  readonly canvas: CropCanvasSize
}): CropRect {
  const { start, current, canvas } = input
  const aspect = input.aspect
  const dx = current.x - start.x
  const dy = current.y - start.y
  const signX = dx < 0 ? -1 : 1
  const signY = dy < 0 ? -1 : 1
  let width = Math.abs(dx)
  let height = Math.abs(dy)
  if (aspect > 0) {
    if (width / aspect >= height) height = width / aspect
    else width = height * aspect
  }
  width = Math.max(1, width)
  height = Math.max(1, height)
  const maxWidth = signX > 0 ? Math.max(1, canvas.width - start.x) : Math.max(1, start.x)
  const maxHeight = signY > 0 ? Math.max(1, canvas.height - start.y) : Math.max(1, start.y)
  const scale = Math.min(1, maxWidth / width, maxHeight / height)
  width *= scale
  height *= scale
  const left = signX > 0 ? start.x : start.x - width
  const top = signY > 0 ? start.y : start.y - height
  return normalizeCropRect({ x: left, y: top, width, height }, canvas) ?? {
    x: Math.max(0, Math.min(canvas.width - 1, signX > 0 ? start.x : start.x - Math.max(1, width))),
    y: Math.max(0, Math.min(canvas.height - 1, signY > 0 ? start.y : start.y - Math.max(1, height))),
    width: Math.min(canvas.width, Math.max(1, Math.round(width))),
    height: Math.min(canvas.height, Math.max(1, Math.round(height))),
  }
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/**
 * 拖拽裁切框的控制点（四角/四边）：返回裁剪到画布、宽高 ≥1 的候选矩形。
 * 角点在有比例锁定时按比例吸附（对角为锚点）；边点只改单边（忽略比例锁定）。
 */
export function resizeCropRect(input: {
  readonly frame: CropRect
  readonly handle: CropHandle
  readonly point: { readonly x: number; readonly y: number }
  readonly canvas: CropCanvasSize
  readonly aspectRatio?: number | null
}): CropRect {
  const { frame, handle, point, canvas } = input
  const hasWest = handle.includes('w')
  const hasEast = handle.includes('e')
  const hasNorth = handle.includes('n')
  const hasSouth = handle.includes('s')
  let left = frame.x
  let top = frame.y
  let right = frame.x + frame.width
  let bottom = frame.y + frame.height
  if (hasWest) left = Math.min(point.x, right - 1)
  if (hasEast) right = Math.max(point.x, left + 1)
  if (hasNorth) top = Math.min(point.y, bottom - 1)
  if (hasSouth) bottom = Math.max(point.y, top + 1)
  left = Math.max(0, left)
  top = Math.max(0, top)
  right = Math.min(canvas.width, right)
  bottom = Math.min(canvas.height, bottom)
  const aspect = input.aspectRatio
  const isCorner = (hasWest || hasEast) && (hasNorth || hasSouth)
  if (aspect && aspect > 0 && isCorner) {
    const anchorX = hasWest ? right : left
    const anchorY = hasNorth ? bottom : top
    let width = Math.max(1, right - left)
    let height = Math.max(1, bottom - top)
    // 依据指针主导方向选择以宽定高或以高定宽。
    if (Math.abs(point.x - anchorX) / aspect >= Math.abs(point.y - anchorY)) height = width / aspect
    else width = height * aspect
    if (hasWest) left = anchorX - width
    else right = anchorX + width
    if (hasNorth) top = anchorY - height
    else bottom = anchorY + height
    // 再次裁剪到画布内（保持锚点、按比例缩小）。
    const overflowLeft = Math.max(0, -left)
    const overflowTop = Math.max(0, -top)
    const overflowRight = Math.max(0, right - canvas.width)
    const overflowBottom = Math.max(0, bottom - canvas.height)
    const shrink = Math.max(overflowLeft, overflowTop, overflowRight, overflowBottom)
    if (shrink > 0) {
      if (hasWest) left = anchorX - (width - shrink)
      else right = anchorX + (width - shrink)
      if (hasNorth) top = anchorY - (height - shrink / aspect)
      else bottom = anchorY + (height - shrink / aspect)
    }
    left = Math.max(0, left)
    top = Math.max(0, top)
    right = Math.min(canvas.width, right)
    bottom = Math.min(canvas.height, bottom)
  }
  return normalizeCropRect({ x: left, y: top, width: right - left, height: bottom - top }, canvas)
    ?? { x: Math.max(0, Math.min(canvas.width - 1, left)), y: Math.max(0, Math.min(canvas.height - 1, top)), width: 1, height: 1 }
}
