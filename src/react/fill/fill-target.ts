import type { EditorDocument } from '../../core/index.js'
import type { EditorContextValue } from '../editor/editor-context.js'
import { createFillPatches, createSolidColorDataUrl, type FillPlacement } from './fill-document.js'
import { traceMaskContour, type ContourPoint } from './trace-contour.js'
import {
  resolveFillSelectionSnapshot,
  resolveFillSelectionSnapshotFromCoverage,
  type FillSelectionBounds,
  type FillSelectionSnapshot,
} from './fill-selection.js'

/**
 * 把"当前应填充到哪里"解析成一个明确的区域。
 *
 * ## 为什么不各写各的
 *
 * 参数栏的填充按钮和画布点击填充必须落到**同一个区域**：用户在画布上点一下
 * 和在参数栏点"前景填充"，预期是同一件事。如果两处各自判断选区状态，
 * 迟早会出现"按钮填了选区、点画布填了整幅"的分歧。
 */
/**
 * 判断选区蒙版是否就是一个**实心矩形**。
 *
 * 矩形选区不该被塞进蒙版里：蒙版意味着"这块颜色只在这里显示"，
 * 而矩形本身就是几何——直接生成矩形形状，用户之后还能拖边界、改圆角。
 * 选区工具最常见的输出就是矩形，值得单独走一条干净的路。
 */
/**
 * 从蒙版里取轮廓。
 *
 * 只在不规则选区时调用：矩形走几何，不需要付出追踪成本。
 */
export async function traceSelectionContour(snapshot: FillSelectionSnapshot): Promise<ContourPoint[]> {
  if (typeof document === 'undefined') return []
  const image = await loadImage(snapshot.dataUrl)
  if (!image) return []
  const width = Math.max(1, Math.round(snapshot.width))
  const height = Math.max(1, Math.round(snapshot.height))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return []
  context.drawImage(image, 0, 0, width, height)
  const { data } = context.getImageData(0, 0, width, height)
  // 同上：取红通道，alpha 不携带信息。
  const coverage = new Uint8ClampedArray(width * height)
  for (let index = 0; index < coverage.length; index += 1) {
    coverage[index] = data[index * 4] ?? 0
  }
  return traceMaskContour(coverage, width, height)
}

export async function isRectangularSelection(snapshot: FillSelectionSnapshot): Promise<boolean> {
  if (typeof document === 'undefined') return false
  const image = await loadImage(snapshot.dataUrl)
  if (!image) return false
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(snapshot.width))
  canvas.height = Math.max(1, Math.round(snapshot.height))
  const context = canvas.getContext('2d')
  if (!context) return false
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  /*
   * 选区蒙版是**亮度编码**：RGB 存覆盖度，alpha 恒为 255
   * （见 `coverageToPngDataUrl`）。按 alpha 判断会得到"整幅都不透明"，
   * 于是任何选区都被当成矩形——这正是套索填充变方的直接原因。
   */
  for (let index = 0; index < data.length; index += 4) {
    if ((data[index] ?? 0) < 250) return false
  }
  return true
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
}

export type FillTarget =
  | {
      readonly ok: true
      readonly selectionActive: boolean
      readonly selectionSnapshot?: FillSelectionSnapshot
      readonly bounds: FillSelectionBounds
      /** 选区本身是实心矩形：可以生成干净的矩形形状，无需蒙版。 */
      readonly rectOnly?: boolean
      /** 不规则选区追踪出的轮廓（蒙版像素坐标）：用于生成路径形状。 */
      readonly contour?: readonly import('./trace-contour.js').ContourPoint[]
    }
  | { readonly ok: false; readonly reason: 'no-selection-asset' | 'empty-selection' }

/**
 * 选区的几何描述：矩形给 `rectOnly`，不规则给 `contour`。
 *
 * 两者互斥——矩形不需要轮廓，轮廓也不需要矩形标记。
 */
async function shapeGeometry(
  snapshot: FillSelectionSnapshot,
): Promise<{ rectOnly: true } | { contour: readonly ContourPoint[] } | Record<string, never>> {
  if (await isRectangularSelection(snapshot)) return { rectOnly: true }
  const contour = await traceSelectionContour(snapshot)
  return contour.length >= 3 ? { contour } : {}
}

/** 画布整幅的填充边界。 */
export function canvasFillBounds(document: EditorDocument): FillSelectionBounds {
  return {
    x: 0,
    y: 0,
    width: Math.max(1, Math.round(document.canvas.width)),
    height: Math.max(1, Math.round(document.canvas.height)),
  }
}

/**
 * 解析填充目标。
 *
 * 只认**活动选区**：导入的蒙版历史或缓存资产都不算——那些可能已经过期，
 * 按它们填充会把颜色画到用户看不见的地方。
 */
export async function resolveFillTarget(editor: EditorContextValue): Promise<FillTarget> {
  const documentScopeActive = editor.editTarget?.kind !== 'mask'
  const definition = documentScopeActive ? editor.pixelSelection?.definition : undefined
  const hasDocumentSelection = Boolean(definition)
  const coverage = documentScopeActive ? editor.selectionDraft.coverage : undefined
  const hasDraftSelection = Boolean(coverage)
  const selectionActive = hasDocumentSelection || hasDraftSelection

  if (!selectionActive) {
    return { ok: true, selectionActive: false, bounds: canvasFillBounds(editor.document) }
  }

  if (hasDocumentSelection) {
    const resolved = await resolveFillSelectionSnapshot({
      ...(definition ? { definition } : {}),
      document: editor.document,
    })
    if (!resolved.snapshot) {
      return {
        ok: false,
        reason: resolved.failure === 'empty-selection' ? 'empty-selection' : 'no-selection-asset',
      }
    }
    return {
      ok: true,
      selectionActive: true,
      selectionSnapshot: resolved.snapshot,
      bounds: resolved.snapshot.bounds,
      ...(await shapeGeometry(resolved.snapshot)),
    }
  }

  // 草稿选区（画布上可见但尚未确认）：尺寸必须与画布一致才能直接当蒙版用。
  if (coverage
    && coverage.width === editor.document.canvas.width
    && coverage.height === editor.document.canvas.height) {
    const resolved = await resolveFillSelectionSnapshotFromCoverage(coverage, editor.document)
    if (!resolved.snapshot) {
      return {
        ok: false,
        reason: resolved.failure === 'empty-selection' ? 'empty-selection' : 'no-selection-asset',
      }
    }
    return {
      ok: true,
      selectionActive: true,
      selectionSnapshot: resolved.snapshot,
      bounds: resolved.snapshot.bounds,
      ...(await shapeGeometry(resolved.snapshot)),
    }
  }

  return { ok: false, reason: 'no-selection-asset' }
}

/**
 * 用纯色填充解析出的目标，返回可直接交给 `applyPatches` 的补丁。
 *
 * 返回 `null` 表示补丁构造失败（颜色非法等），调用方负责提示。
 */
export function buildSolidFillPatches(
  document: EditorDocument,
  target: Extract<FillTarget, { ok: true }>,
  color: string,
  placement: FillPlacement,
): ReturnType<typeof createFillPatches> {
  const paintDataUrl = createSolidColorDataUrl(color, target.bounds.width, target.bounds.height)
  if (!paintDataUrl) return { applied: false, reason: 'invalid' } as ReturnType<typeof createFillPatches>
  return createFillPatches(document, {
    color,
    paintDataUrl,
    placement,
    selectionActive: target.selectionActive,
    ...(target.selectionSnapshot
      ? { selectionSnapshot: target.selectionSnapshot, bounds: target.bounds }
      : {}),
  })
}
