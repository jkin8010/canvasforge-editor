import type { EditorDocument } from '../../core/index.js'
import {
  createSelectionPixelSpace,
  type SelectionDocumentRect,
  type SelectionLayerBox,
  type SelectionPixelSpace,
  type SelectionRaster,
} from '../../core/selection/index.js'
import type { ViewportState } from '../../engine/types.js'

/**
 * 覆盖层坐标链路（CUT-01C-2）：
 *
 * ```
 * coverage（源资产像素） → 图层资产变换 → 文档坐标 → zoomLayer(tree) → 屏幕 CSS px
 * ```
 *
 * 冻结契约给出前两步（`selection-coordinates.ts`，DPR 不参与）；这里只补最后一步
 * `screen = pan + document * zoom`（与 FIX-VIEWPORT-COORD 的视口约定一致）以及渲染用的
 * 位图/几何工具。**不读 `devicePixelRatio`**：覆盖层的 backing store 缩放由组件负责，
 * 本模块的几何值全部是文档/CSS px。
 */

export interface ScreenRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 图层在文档中的轴对齐框（含缩放/翻转；旋转/斜切会被冻结契约拒绝）。 */
export function selectionLayerBox(document: EditorDocument, layerId: string): SelectionLayerBox | undefined {
  const layer = document.layers[layerId]
  if (!layer) return undefined
  return {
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
  }
}

/** 选区栅格落在文档坐标里的矩形（= 图层资产变换后的可见框）。 */
export function selectionRasterDocumentRect(
  document: EditorDocument,
  layerId: string,
  raster: { readonly width: number; readonly height: number },
): SelectionDocumentRect | undefined {
  const layer = document.layers[layerId]
  if (!layer) return undefined
  const width = layer.size.width * Math.abs(layer.transform.scaleX)
  const height = layer.size.height * Math.abs(layer.transform.scaleY)
  if (!(width > 0) || !(height > 0)) return undefined
  return {
    // 翻转时可见框仍从左上角开始：映射由冻结契约的像素空间负责，这里只给外框。
    x: layer.transform.x,
    y: layer.transform.y,
    width,
    height,
  }
}

/** 冻结契约的像素空间（coverage 像素 ↔ 文档坐标）；非法图层框直接抛错。 */
export function createOverlayPixelSpace(
  layerBox: SelectionLayerBox,
  assetSize: { readonly width: number; readonly height: number },
): SelectionPixelSpace {
  return createSelectionPixelSpace({
    assetWidth: assetSize.width,
    assetHeight: assetSize.height,
    layer: layerBox,
  })
}

/** 文档矩形 → 屏幕 CSS 矩形：`screen = pan + document * zoom`。 */
export function documentRectToScreenRect(rect: SelectionDocumentRect, viewport: ViewportState): ScreenRect {
  return {
    x: viewport.pan.x + rect.x * viewport.zoom,
    y: viewport.pan.y + rect.y * viewport.zoom,
    width: rect.width * viewport.zoom,
    height: rect.height * viewport.zoom,
  }
}

export interface OverlayTintOptions {
  /** 覆盖层颜色（RGB，0–255）。 */
  readonly color?: readonly [number, number, number]
  /** 覆盖层最大不透明度（0–1）；coverage 归一化后相乘。 */
  readonly opacity?: number
}

export const DEFAULT_OVERLAY_TINT: Required<OverlayTintOptions> = {
  color: [26, 109, 255],
  opacity: 0.35,
}

/**
 * coverage → RGBA 着色位图（纯函数，便于单测逐像素断言）。
 *
 * `alpha = coverage/255 * maxOpacity`：软边因此**线性**显示，不会因为重复叠加而变暗
 * （Draft 预览每次都从原始覆盖度重算，见 `selection-draft-reducer`）。
 */
export function createCoverageTintPixels(
  raster: SelectionRaster,
  options: OverlayTintOptions = {},
): Uint8ClampedArray {
  const color = options.color ?? DEFAULT_OVERLAY_TINT.color
  const opacity = options.opacity ?? DEFAULT_OVERLAY_TINT.opacity
  if (!(opacity >= 0 && opacity <= 1)) throw new RangeError('Overlay tint opacity must be within [0, 1]')
  const pixels = new Uint8ClampedArray(raster.width * raster.height * 4)
  for (let index = 0; index < raster.coverage.length; index += 1) {
    const coverage = raster.coverage[index]!
    const offset = index * 4
    pixels[offset] = color[0]
    pixels[offset + 1] = color[1]
    pixels[offset + 2] = color[2]
    pixels[offset + 3] = Math.round((coverage / 255) * opacity * 255)
  }
  return pixels
}

/**
 * 选区**边界**的覆盖度阈值（CUT-02-FIX3）。
 *
 * 抗锯齿/羽化会在真实边界外留下 coverage < 50% 的过渡带；若用 `> 0` 求包围盒，
 * 这圈过渡带会把边界"撑大"（WebKit 的亚像素拖拽尤其明显，导致同一逻辑选区在
 * 不同引擎/不同 DPR 下报出不同的文档矩形）。因此**上报/描边用的边界**以
 * `coverage >= 50%` 为准（AA 过渡中点恰为 128），而**绘制位图**仍用完整覆盖度
 * 以保留软边外观。
 */
export const SELECTION_BOUNDARY_COVERAGE_THRESHOLD = 128

/** coverage 的像素包围盒（阈值为包含的最小覆盖度；空选区返回 undefined）。 */
export function coveragePixelBounds(
  raster: SelectionRaster,
  threshold = 1,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | undefined {
  const { width, height, coverage } = raster
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (coverage[y * width + x]! < threshold) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return undefined
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

/** coverage 的像素质心（按覆盖度加权）；空选区返回 undefined。 */
export function coveragePixelCentroid(
  raster: SelectionRaster,
  threshold = 1,
): { readonly x: number; readonly y: number } | undefined {
  const { width, height, coverage } = raster
  let weight = 0
  let sumX = 0
  let sumY = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = coverage[y * width + x]!
      if (value < threshold) continue
      weight += value
      sumX += x * value
      sumY += y * value
    }
  }
  if (weight === 0) return undefined
  return { x: sumX / weight, y: sumY / weight }
}

/** coverage 包围盒 → 文档矩形（供边界描边/命中与 E2E 几何判据）。 */
export function coverageDocumentRect(
  document: EditorDocument,
  layerId: string,
  raster: SelectionRaster,
  threshold = 1,
  assetIdOverride?: string,
): SelectionDocumentRect | undefined {
  const box = selectionLayerBox(document, layerId)
  const bounds = coveragePixelBounds(raster, threshold)
  if (!box || !bounds) return undefined
  // 蒙版作用域：像素空间 = 该图层**蒙版资产**像素（尺寸可能与图层元素资产不同）。
  const assetSize = assetIdOverride
    ? (() => {
        const asset = document.assets[assetIdOverride]
        return { width: asset?.width ?? raster.width, height: asset?.height ?? raster.height }
      })()
    : { width: raster.width, height: raster.height }
  const space = createOverlayPixelSpace(box, assetSize)
  const unitX = (box.width * Math.abs(box.scaleX)) / space.assetWidth
  const unitY = (box.height * Math.abs(box.scaleY)) / space.assetHeight
  return {
    x: box.x + bounds.x * unitX,
    y: box.y + bounds.y * unitY,
    width: bounds.width * unitX,
    height: bounds.height * unitY,
  }
}

/**
 * coverage → 不透明灰度 PNG 的 data URL（确认选区时作为**新资产**写入文档）。
 *
 * 编码纪律与遮罩资产一致：灰度值 = coverage（0–255），alpha 恒 255；
 * 与 Rust 侧 `selection-refine` 输出的"恒不透明灰度"保持同一形状。
 */
export function coverageToPngDataUrl(raster: SelectionRaster): string {
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Selection coverage encoding requires a 2D canvas context')
  const image = context.createImageData(raster.width, raster.height)
  for (let index = 0; index < raster.coverage.length; index += 1) {
    const value = raster.coverage[index]!
    const offset = index * 4
    image.data[offset] = value
    image.data[offset + 1] = value
    image.data[offset + 2] = value
    image.data[offset + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}
