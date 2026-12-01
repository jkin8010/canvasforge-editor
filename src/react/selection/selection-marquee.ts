import type { EditorDocument } from '../../core/index.js'
import { clampSelectionCoverage, createSelectionRaster, type SelectionRaster } from '../../core/selection/index.js'
import {
  createSelectionPixelSpace,
  documentRectToSelectionPixelRect,
  selectionPixelUnitSize,
  type SelectionPixelSpace,
} from '../../core/selection/selection-coordinates.js'
import { checkSelectionResultFreshness, type SelectionComputeTarget } from '../../core/selection/selection-freshness.js'
import type { Point } from '../../engine/types.js'

/**
 * Marquee Selection（CUT-02）：矩形/椭圆拖拽 → **源资产像素空间**的抗锯齿覆盖度。
 *
 * 坐标纪律（沿用冻结契约 `selection-coordinates.ts`）：
 * - 拖拽输入是**文档坐标**；这里只做"文档 → 源资产像素"的线性映射
 *   （`span = layer.size * |scale|`，翻转时按 `assetWidth - fraction*assetWidth` 镜像）；
 * - 输出栅格尺寸 = 源资产尺寸；**不读 `devicePixelRatio`**、不参与任何屏幕像素；
 * - 与冻结契约的整数版 `documentRectToSelectionPixelRect`（floor/ceil 取整）不同，
 *   抗锯齿需要**分数边缘**，因此这里保留小数，只在栅格化时按像素中心采样。
 *
 * **Anti-alias ≠ Feather**：抗锯齿是"形状边缘在一个像素内的解析覆盖"（有符号距离场
 * `coverage = clamp(0.5 - sdf, 0, 1)`，即边缘两侧各 0.5px 的线性过渡，最多 1px 宽）；
 * Feather 是用户参数控制的**多像素**软化（走 processor 的 `selection-refine`）。
 * 两者都在源像素空间，先抗锯齿栅格化，再做形态学/羽化。
 */

export type MarqueeShape = 'rectangle' | 'ellipse'

/** 文档级 draft target 的哨兵图层 id（SEL-DOC-01）：继续满足冻结契约的身份字段比较。 */
export const DOCUMENT_SCOPE_LAYER_ID = '__document__'

export interface MarqueeDragInput {
  /** 拖拽起点（文档坐标）。 */
  readonly start: Point
  /** 当前点（文档坐标）。 */
  readonly current: Point
  /** Shift：约束为正方形/正圆。 */
  readonly shiftKey: boolean
  /** Option/Alt：以起点为中心绘制。 */
  readonly altKey: boolean
}

export interface DocumentRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 源像素空间里允许的最小边长：小于它视为"误点"，不产生选区。 */
export const MIN_MARQUEE_SOURCE_PIXELS = 1

/** 拖拽 → 归一化文档矩形（反向拖拽、Shift 正方形、Alt 居中都在这里完成）。 */
export function createMarqueeDocumentRect(input: MarqueeDragInput): DocumentRect {
  const dx = input.current.x - input.start.x
  const dy = input.current.y - input.start.y
  if (input.shiftKey) {
    // 正方形：取两个方向里较大的边长，符号跟随各自方向（反向拖拽仍是同一正方形）。
    const size = Math.max(Math.abs(dx), Math.abs(dy))
    const signedX = dx < 0 ? -size : size
    const signedY = dy < 0 ? -size : size
    return input.altKey
      ? rectFromCenter(input.start, { x: signedX, y: signedY })
      : normalizeRect(input.start, { x: input.start.x + signedX, y: input.start.y + signedY })
  }
  return input.altKey
    ? rectFromCenter(input.start, { x: dx, y: dy })
    : normalizeRect(input.start, input.current)
}

function normalizeRect(a: Point, b: Point): DocumentRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  }
}

function rectFromCenter(center: Point, delta: Point): DocumentRect {
  return {
    x: center.x - Math.abs(delta.x),
    y: center.y - Math.abs(delta.y),
    width: Math.abs(delta.x) * 2,
    height: Math.abs(delta.y) * 2,
  }
}

/** 分数源像素矩形（可能越界；由 `clampSourceRect` 裁剪）。 */
export interface SourcePixelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * 建立冻结契约的像素空间（**唯一**合法入口）。
 *
 * `createSelectionPixelSpace` 会校验资产尺寸、图层框、缩放，并**显式拒绝旋转/斜切**
 * （`src/core/selection/selection-coordinates.ts` 的契约要求）。因此本模块不再自造
 * `spanX/spanY` 映射：任何不支持的图层都会在这里抛 `RangeError`，由 UI 显式提示，
 * 不会静默产生错位选区。
 */
export function createMarqueePixelSpace(
  document: EditorDocument,
  layerId: string,
  assetIdOverride?: string,
): { readonly space: SelectionPixelSpace } | undefined {
  const layer = document.layers[layerId]
  if (!layer) return undefined
  const asset = assetIdOverride
    ? document.assets[assetIdOverride]
    : ('assetId' in layer ? document.assets[layer.assetId] : undefined)
  return {
    space: createSelectionPixelSpace({
      assetWidth: asset?.width ?? layer.size.width,
      assetHeight: asset?.height ?? layer.size.height,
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
    }),
  }
}

/** 该图层是否支持 Marquee 选区（冻结契约拒绝旋转/斜切 ⇒ 返回 false，不抛错）。 */
export function isMarqueeLayerSupported(document: EditorDocument, layerId: string, assetIdOverride?: string): boolean {
  try {
    return createMarqueePixelSpace(document, layerId, assetIdOverride) !== undefined
  } catch {
    return false
  }
}

/**
 * 文档矩形 → 源资产像素矩形（**分数**边缘，含翻转镜像）。
 *
 * 映射参数全部来自冻结契约：`selectionPixelUnitSize(space)` 给出"1 源像素 = 多少文档单位"，
 * `space.layer.flipX/flipY` 是契约归一化后的翻转标志。整数取整版由契约的
 * `documentRectToSelectionPixelRect` 提供（floor/ceil）；抗锯齿需要分数边缘，
 * 因此这里保留小数——两者在整数对齐矩形上逐值一致（有单测对拍）。
 */
export function documentRectToSourcePixelRect(
  document: EditorDocument,
  layerId: string,
  rect: DocumentRect,
  assetIdOverride?: string,
): SourcePixelRect | undefined {
  const created = createMarqueePixelSpace(document, layerId, assetIdOverride)
  if (!created) return undefined
  const { space } = created
  const unit = selectionPixelUnitSize(space)
  if (!(unit.x > 0) || !(unit.y > 0)) return undefined
  const toPixelX = (documentX: number): number => {
    const fraction = (documentX - space.layer.x) / (unit.x * space.assetWidth)
    return (space.layer.flipX ? 1 - fraction : fraction) * space.assetWidth
  }
  const toPixelY = (documentY: number): number => {
    const fraction = (documentY - space.layer.y) / (unit.y * space.assetHeight)
    return (space.layer.flipY ? 1 - fraction : fraction) * space.assetHeight
  }
  const x0 = toPixelX(rect.x)
  const x1 = toPixelX(rect.x + rect.width)
  const y0 = toPixelY(rect.y)
  const y1 = toPixelY(rect.y + rect.height)
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    width: Math.abs(x1 - x0),
    height: Math.abs(y1 - y0),
  }
}

/** 裁剪到 `[0, assetWidth] × [0, assetHeight]`（越界拖拽只保留有效部分）。 */
export function clampSourceRect(
  rect: SourcePixelRect,
  bounds: { readonly width: number; readonly height: number },
): SourcePixelRect | undefined {
  const x0 = Math.max(0, Math.min(rect.x, rect.x + rect.width))
  const x1 = Math.min(bounds.width, Math.max(rect.x, rect.x + rect.width))
  const y0 = Math.max(0, Math.min(rect.y, rect.y + rect.height))
  const y1 = Math.min(bounds.height, Math.max(rect.y, rect.y + rect.height))
  const width = x1 - x0
  const height = y1 - y0
  if (width < MIN_MARQUEE_SOURCE_PIXELS || height < MIN_MARQUEE_SOURCE_PIXELS) return undefined
  return { x: x0, y: y0, width, height }
}

/**
 * 形状的有符号距离（源像素单位，像素中心 `p`；`<= 0` 表示在形状内）。
 *
 * - 矩形：到四条边的最大内距（标准 box SDF）；
 * - 椭圆：径向近似 `(q - 1) * min(rx, ry)`，`q = sqrt((dx/rx)² + (dy/ry)²)`。
 *   这是**近似**（真实椭圆 SDF 无初等闭式），误差远小于 1px，用于抗锯齿足够；
 *   需要逐位一致时应以这里为唯一实现（golden 数值也基于它）。
 */
export function marqueeSignedDistance(shape: MarqueeShape, rect: SourcePixelRect, px: number, py: number): number {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const halfWidth = rect.width / 2
  const halfHeight = rect.height / 2
  if (shape === 'rectangle') {
    const dx = Math.abs(px - cx) - halfWidth
    const dy = Math.abs(py - cy) - halfHeight
    return Math.max(dx, dy)
  }
  const nx = halfWidth === 0 ? 0 : (px - cx) / halfWidth
  const ny = halfHeight === 0 ? 0 : (py - cy) / halfHeight
  const q = Math.sqrt(nx * nx + ny * ny)
  return (q - 1) * Math.min(halfWidth, halfHeight)
}

/** 1px 线性抗锯齿：边缘 0.5px 过渡（sdf=0 ⇒ 0.5 = 128）。 */
export function coverageFromSignedDistance(distance: number): number {
  return clampSelectionCoverage((0.5 - distance) * 255)
}

/**
 * 形状 → 覆盖度栅格（抗锯齿）。只遍历包围盒 ±2px（形状外恒为 0），因此成本与框面积成正比，
 * 与资产整体尺寸无关；越界部分由 `clampSourceRect` 先行裁剪。
 */
export function rasterizeMarqueeCoverage(
  shape: MarqueeShape,
  rect: SourcePixelRect,
  bounds: { readonly width: number; readonly height: number },
): SelectionRaster {
  const raster = createSelectionRaster(bounds.width, bounds.height)
  const startX = Math.max(0, Math.floor(rect.x) - 2)
  const endX = Math.min(bounds.width, Math.ceil(rect.x + rect.width) + 2)
  const startY = Math.max(0, Math.floor(rect.y) - 2)
  const endY = Math.min(bounds.height, Math.ceil(rect.y + rect.height) + 2)
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const distance = marqueeSignedDistance(shape, rect, x + 0.5, y + 0.5)
      if (distance >= 0.5) continue
      raster.coverage[y * bounds.width + x] = coverageFromSignedDistance(distance)
    }
  }
  return raster
}

/**
 * 文档矩形 → 覆盖度（Marquee 的完整栅格化链路；供交互与单测共用）。
 *
 * 极小/越界后为空时返回 `undefined`（调用方据此不产生预览，也不进 History）；
 * 图层不支持（旋转/斜切）时**抛 `RangeError`**（冻结契约的信号，不静默降级）。
 */
export function marqueeCoverageForDocumentRect(
  document: EditorDocument,
  layerId: string,
  shape: MarqueeShape,
  rect: DocumentRect,
  assetIdOverride?: string,
): { readonly coverage: SelectionRaster; readonly sourceRect: SourcePixelRect } | undefined {
  const created = createMarqueePixelSpace(document, layerId, assetIdOverride)
  if (!created) return undefined
  const { space } = created
  const bounds = { width: space.assetWidth, height: space.assetHeight }
  const sourceRect = documentRectToSourcePixelRect(document, layerId, rect, assetIdOverride)
  if (!sourceRect) return undefined
  const clamped = clampSourceRect(sourceRect, bounds)
  if (!clamped) return undefined
  return { coverage: rasterizeMarqueeCoverage(shape, clamped, bounds), sourceRect: clamped }
}

/**
 * 契约一致性自检入口：整数取整版矩形（供测试与冻结契约对拍）。
 * 生产路径用分数版（抗锯齿），两者在整数对齐输入上必须逐值一致。
 */
export function documentRectToContractPixelRect(
  document: EditorDocument,
  layerId: string,
  rect: DocumentRect,
) {
  const created = createMarqueePixelSpace(document, layerId)
  if (!created) return undefined
  return documentRectToSelectionPixelRect(created.space, rect)
}

/**
 * 空选区底栅格（Marquee 没有"既有选区"时作为 base）。
 *
 * 放在本模块而不是 draft reducer 里：`tests/react/selection-processor-structure.test.ts` 禁止
 * 生产 draft 模块 runtime-import 冻结契约的 `selection-coverage.js`（防止绕过 WASM 走 naive 计算）。
 * 这里只是**构造**一个全 0 栅格，不参与任何布尔/细化计算。
 */
export function createEmptySelectionBase(width: number, height: number): SelectionRaster {
  return createSelectionRaster(width, height)
}

/** Marquee draft 的目标身份（与冻结契约 `SelectionComputeTarget` 同字段，去掉 requestId）。 */
export interface MarqueeDraftTarget {
  readonly documentId: string
  /**
   * 选区作用域（SEL-DOC-01）：
   * - `document`：文档级选区（覆盖整张画布，1 文档像素 = 1 栅格像素，生产路径）；
   * - `mask`：蒙版级选区（编辑目标 = 蒙版缩略图，像素空间 = 蒙版资产像素）；
   * - `layer`：旧 CUT-02 的图层资产空间（历史/测试兼容）。
   */
  readonly scope: 'document' | 'mask' | 'layer'
  /** 文档级时固定为 `__document__` 哨兵。 */
  readonly layerId: string
  readonly sourceAssetId: string
}

/**
 * 两个目标是否指向同一个 Marquee draft 目标。
 *
 * 直接复用冻结契约 `checkSelectionResultFreshness` 的比较口径（把 requestId 固定成同一个值）：
 * 文档 / 图层 / 源资产任一不匹配即视为不同目标，避免"切层后沿用旧 draft"。
 */
export function isSameMarqueeDraftTarget(left: MarqueeDraftTarget, right: MarqueeDraftTarget): boolean {
  if (left.scope !== right.scope) return false
  const asComputeTarget = (target: MarqueeDraftTarget): SelectionComputeTarget => ({
    documentId: target.documentId,
    layerId: target.layerId,
    sourceAssetId: target.sourceAssetId,
    requestId: 'same-target',
    sourceRevision: '',
  })
  return checkSelectionResultFreshness(asComputeTarget(left), asComputeTarget(right)).accepted
}

/**
 * 是否可以**复用当前 draft**继续拖拽（CUT-02-FIX3）。
 *
 * 复用条件（全部满足）：
 * - reducer 里的 draft 处于 `preview`（未确认的预览可以被同一目标的后续拖拽覆盖）；
 * - `begin` 之前记录的 ref 目标与 reducer 的 `state.target` 一致（防止 ref/state 分叉窗口期）；
 * - 该目标与新目标（文档 + 图层 + 源资产）完全一致。
 *
 * 任一不满足 ⇒ 必须丢弃旧 draft 并为新目标重新 `begin`，**绝不能**把新图层的覆盖度送进旧目标。
 */
/**
 * 已确认选区的**快速缓存**（`confirmedSelection`）能否作为下一次 Marquee 的 base。
 *
 * CUT-02-FIX4：缓存只记录"确认时那份覆盖度"，而用户可能已经**清除/替换**选区
 *（Masks 面板 Clear 只清 `pixelSelection`，选区资产与缓存仍可能留在文档里）。
 * 因此复用缓存必须同时满足：
 *  - 缓存属于当前图层，且其选区资产仍在文档中；
 *  - `pixelSelection`（当前**有效**的已确认选区）存在、是栅格、指向**同一份**选区资产；
 *  - `pixelSelection` 的来源图层就是当前图层。
 * 任一不满足 ⇒ 不得复用缓存（否则 Add/Subtract 会把已清除的旧选区合并回来）。
 */
/**
 * 未选中图层时的**隐式目标**：取文档里最上层的图像图层。
 *
 * FIX7（产品决策）：选区工具不应强制用户先点选图层 —— 没有选中任何图层时，
 * 自动以最上层图像图层为作用域，并把该图层设为当前选中（用户可见、可确认）。
 * 文档里没有图像图层时返回 `undefined`（调用方给出提示）。
 */
export function findTopmostImageLayerId(document: EditorDocument): string | undefined {
  const rootIds = document.rootLayerIds
  for (let index = rootIds.length - 1; index >= 0; index -= 1) {
    const layerId = rootIds[index]
    const layer = layerId ? document.layers[layerId] : undefined
    if (layer?.type === 'image') return layer.id
  }
  // 兜底：非根层嵌套时按 layers 的插入顺序取最后一个图像图层。
  for (const layer of Object.values(document.layers)) {
    if (layer.type === 'image') return layer.id
  }
  return undefined
}

export function canReuseConfirmedSelectionBase(input: {
  readonly cached: { readonly layerId: string; readonly assetId: string } | null | undefined
  readonly pixelSelection: {
    readonly sourceLayerId?: string
    readonly definition?: { readonly kind: string; readonly assetId?: string; readonly [field: string]: unknown }
  } | null | undefined
  readonly layerId: string
  /** 作用域：document/mask 的 pixelSelection **没有** sourceLayerId；layer 仍要求来源图层一致。 */
  readonly scope?: 'document' | 'mask' | 'layer'
  readonly assetExists: (assetId: string) => boolean
}): boolean {
  const { cached, pixelSelection, layerId, assetExists } = input
  if (!cached) return false
  if (cached.layerId !== layerId) return false
  if (!assetExists(cached.assetId)) return false
  const definition = pixelSelection?.definition
  if (!pixelSelection || definition?.kind !== 'raster') return false
  if (definition.assetId !== cached.assetId) return false
  // 文档级/蒙版级选区的 pixelSelection **没有** sourceLayerId（SEL-DOC-01）；图层级仍要求来源图层一致。
  if ((input.scope !== undefined && input.scope !== 'layer') || layerId === DOCUMENT_SCOPE_LAYER_ID) return true
  return pixelSelection.sourceLayerId === layerId
}

export function canReuseMarqueeDraft(input: {
  readonly previous: MarqueeDraftTarget | null
  readonly draftStatus: 'idle' | 'preview' | 'confirmed'
  readonly draftTarget: MarqueeDraftTarget | null
  readonly next: MarqueeDraftTarget
}): boolean {
  const { previous, draftStatus, draftTarget, next } = input
  if (draftStatus !== 'preview') return false
  if (!previous || !draftTarget) return false
  return isSameMarqueeDraftTarget(previous, next) && isSameMarqueeDraftTarget(draftTarget, next)
}
