/**
 * Magic Wand（CUT-04，颜色相似选区）。
 *
 * ## 冻结的颜色度量
 * - **线性 RGB（sRGB→linear）+ alpha 预乘**后的四通道欧氏距离：
 *   `distance = 255 * sqrt(((Δr)² + (Δg)² + (Δb)² + (Δa)²) / 4)`，四通道权重相同；
 *   `tolerance ∈ [0,255]` 直接与该距离比较（`distance <= tolerance` 视为匹配）。
 * - **透明规则**（先于距离判定）：
 *   - 两个像素都全透明（a1 = a2 = 0）⇒ 匹配（距离 0）；
 *   - 一个全透明、另一个不是 ⇒ 不匹配（距离视为 +∞）；
 *   - 比较前 RGB 已按 alpha 预乘，近透明像素的 RGB 噪声不会被放大。
 * - 选择线性 RGB 而不是 Lab 的理由：与渲染/合成管线一致、无色彩空间转换表，
 *   且预乘 alpha 让"半透明边缘"的距离单调可解释；Lab 的感知均匀性对本工具的
 *   tolerance 使用方式没有决定性收益。
 *
 * ## 冻结的 Anti-alias
 * `aaBand = max(1, round(tolerance * 0.1))`；`distance <= tolerance ⇒ 255`，
 * 带内 `coverage = round(255 * (1 - (distance - tolerance) / aaBand))`，带外 0。
 *
 * ## 冻结的隐藏/锁定层规则
 * 合成只包含 `visible !== false` 的图层（隐藏层不参与采样）；**锁定层仍参与合成**
 * （锁定只影响编辑，不影响显示）。合成在 **sRGB 8-bit** 空间按文档顺序合成
 * （**W3C compositing**：每层应用 `opacity`、栅格 `mask` 与 `blendMode`），
 * 与渲染器（Leafer）一致，**从文档模型合成**，不抓画布截图 ⇒ 天然排除
 * 编辑器覆盖层/选区轮廓/Mask UI。
 *
 * ## 冻结的图层 mask 规则（与 Leafer 桥 `applyRasterMaskPreview` 逐式一致）
 * `level = round(mR·0.2126 + mG·0.7152 + mB·0.0722)`；`level' = level · maskA / 255`；
 * `coverage = inverted ? 255 − level' : level'`；`sourceAlpha = round(sourceAlpha · coverage / 255)`。
 * 蒙版贴图**拉伸到源图像素尺寸**（图层资产空间，随图层 transform 一起变换）；
 * `mask.enabled === false` 不应用。矢量蒙版（`sourceLayerId`）由调用方用
 * `createVectorMaskDataUrl` 投影成同尺寸蒙版图，通过 `maskImages`（按 layerId）传入，
 * 优先级高于 `mask.assetId` 栅格。
 */
import type {
  EditorDocument,
  EditorLayer,
  ImageLayer,
  LayerMask,
  ShapeLayer,
  TextLayer,
} from '../../core/index.js'
import { createSelectionRaster, type SelectionRaster } from '../../core/selection/index.js'
import { createLayerMaskDataUrl, createVectorMaskDataUrl, createVectorMaskedLayerDataUrl } from '../../engine/leafer/vector-mask-svg.js'
import {
  createLayerMaskProjection,
  layerDocumentMatrix,
  layerLocalMatrix as sharedLayerLocalMatrix,
  projectMaskIntoLeafSpace,
} from '../../core/layers/mask-projection.js'
import { resolveClippingBase } from '../../core/layers/clipping.js'

export interface RgbaImage {
  readonly width: number
  readonly height: number
  /** sRGB 8-bit, 非预乘 RGBA。 */
  readonly data: Uint8ClampedArray
}

export type WandSampleMode = 'point' | '3x3' | '5x5'
export type WandSourceMode = 'this-layer' | 'all-layers'

export interface WandOptions {
  readonly tolerance: number
  readonly sample: WandSampleMode
  /** 采样源：This Layer（仅目标层）/ All Layers（文档模型合成）。 */
  readonly source: WandSourceMode
  readonly contiguous: boolean
  readonly antiAlias: boolean
}

export const WAND_TOLERANCE_MIN = 0
export const WAND_TOLERANCE_MAX = 255
/** 时间片预算（ms）：每处理这么久就让出主线程一次（大图不冻结 UI）。 */
export const WAND_CHUNK_BUDGET_MS = 8

/** sRGB 8-bit → linear [0,1]（标准 IEC 61966-2-1 分段函数）。 */
export function srgbToLinear(value: number): number {
  const channel = Math.max(0, Math.min(255, value)) / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

/** 预乘线性颜色（r,g,b 已在 linear 空间，a ∈ [0,1]）。 */
export interface PremultipliedLinearColor {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

export function premultipliedLinearColor(rgba: {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}): PremultipliedLinearColor {
  const alpha = Math.max(0, Math.min(255, rgba.a)) / 255
  return {
    r: srgbToLinear(rgba.r) * alpha,
    g: srgbToLinear(rgba.g) * alpha,
    b: srgbToLinear(rgba.b) * alpha,
    a: alpha,
  }
}

/**
 * 颜色距离（0–255；不匹配的透明组合返回 +∞）。
 * 距离 = 255 * sqrt(Σ(Δc)² / 4)，四通道（预乘线性 RGB + alpha）等权。
 */
export function colorDistance(
  left: PremultipliedLinearColor,
  right: PremultipliedLinearColor,
): number {
  if (left.a === 0 && right.a === 0) return 0
  if ((left.a === 0) !== (right.a === 0)) return Number.POSITIVE_INFINITY
  const dr = left.r - right.r
  const dg = left.g - right.g
  const db = left.b - right.b
  const da = left.a - right.a
  return 255 * Math.sqrt((dr * dr + dg * dg + db * db + da * da) / 4)
}

/** tolerance → 抗锯齿回落带宽（冻结）。 */
export function aaBandForTolerance(tolerance: number): number {
  return Math.max(1, Math.round(tolerance * 0.1))
}

/** 距离 → 覆盖度（0–255，含 AA 带；关闭 AA 时硬边）。 */
export function coverageForDistance(distance: number, tolerance: number, antiAlias: boolean): number {
  if (distance <= tolerance) return 255
  if (!antiAlias) return 0
  const band = aaBandForTolerance(tolerance)
  const falloff = 1 - (distance - tolerance) / band
  if (falloff <= 0) return 0
  return Math.max(0, Math.min(255, Math.round(255 * falloff)))
}

/** 采样窗口半径（源像素）：point=0、3×3=1、5×5=2。 */
export function sampleRadius(mode: WandSampleMode): number {
  if (mode === '3x3') return 1
  if (mode === '5x5') return 2
  return 0
}

function readPixel(image: RgbaImage, x: number, y: number): { r: number; g: number; b: number; a: number } {
  const index = (y * image.width + x) * 4
  return {
    r: image.data[index]!,
    g: image.data[index + 1]!,
    b: image.data[index + 2]!,
    a: image.data[index + 3]!,
  }
}

/**
 * 采样（Point / 3×3 / 5×5）：对窗口内像素取**预乘线性**均值；窗口越界时夹取到图像边缘
 * （边界像素重复），保证确定性与"边缘不偏暗"。
 */
export function sampleWandColor(
  image: RgbaImage,
  center: { readonly x: number; readonly y: number },
  mode: WandSampleMode,
): PremultipliedLinearColor {
  const radius = sampleRadius(mode)
  if (radius === 0) return premultipliedLinearColor(readPixel(image, center.x, center.y))
  let r = 0
  let g = 0
  let b = 0
  let a = 0
  let count = 0
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const x = Math.max(0, Math.min(image.width - 1, center.x + dx))
      const y = Math.max(0, Math.min(image.height - 1, center.y + dy))
      const color = premultipliedLinearColor(readPixel(image, x, y))
      r += color.r
      g += color.g
      b += color.b
      a += color.a
      count += 1
    }
  }
  return { r: r / count, g: g / count, b: b / count, a: a / count }
}

/** 逐像素匹配判定所需的闭包（预乘线性 + tolerance + AA）。 */
function createMatchTest(
  image: RgbaImage,
  seedColor: PremultipliedLinearColor,
  options: WandOptions,
): (x: number, y: number) => number {
  // 缓存必须用**类型化数组**：大图（2048²）逐像素 Map<number, number> 会占数百 MB 并拖慢主线程，
  // 类型化数组是 W*H 字节 + W*H 标记位，既快又不阻塞 UI（大图不冻结的关键之一）。
  const values = new Uint8Array(image.width * image.height)
  const computed = new Uint8Array(image.width * image.height)
  return (x: number, y: number): number => {
    const index = y * image.width + x
    if (computed[index]) return values[index]!
    const distance = colorDistance(premultipliedLinearColor(readPixel(image, x, y)), seedColor)
    const value = coverageForDistance(distance, options.tolerance, options.antiAlias)
    values[index] = value
    computed[index] = 1
    return value
  }
}

/**
 * 扫描线 flood fill（4 邻域、非递归）：只有 `coverage > 0` 的像素连通到采样点才被选中。
 * 返回该连通域的覆盖度（带内像素保留各自的 AA 值）。
 */
export function floodFillWand(
  image: RgbaImage,
  seed: { readonly x: number; readonly y: number },
  test: (x: number, y: number) => number,
): SelectionRaster {
  const raster = createSelectionRaster(image.width, image.height)
  const visited = new Uint8Array(image.width * image.height)
  const stack: Array<[number, number]> = [[seed.x, seed.y]]
  while (stack.length > 0) {
    const [sx, sy] = stack.pop()!
    if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue
    if (visited[sy * image.width + sx]) continue
    if (test(sx, sy) <= 0) continue
    // 向左右扩展这条扫描线，并把上下两行的候选点压栈。
    let left = sx
    while (left > 0 && !visited[sy * image.width + left - 1] && test(left - 1, sy) > 0) left -= 1
    let right = sx
    while (right < image.width - 1 && !visited[sy * image.width + right + 1] && test(right + 1, sy) > 0) right += 1
    for (let x = left; x <= right; x += 1) {
      visited[sy * image.width + x] = 1
      raster.coverage[sy * image.width + x] = test(x, sy)
    }
    for (const y of [sy - 1, sy + 1]) {
      if (y < 0 || y >= image.height) continue
      for (let x = left; x <= right; x += 1) {
        if (!visited[y * image.width + x] && test(x, y) > 0) stack.push([x, y])
      }
    }
  }
  return raster
}

/** 非连续模式：全图扫描（同色像素在全图任意位置都被选中）。 */
export function scanAllWand(
  image: RgbaImage,
  test: (x: number, y: number) => number,
): SelectionRaster {
  const raster = createSelectionRaster(image.width, image.height)
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      raster.coverage[y * image.width + x] = test(x, y)
    }
  }
  return raster
}

export interface WandRunResult {
  readonly coverage: SelectionRaster
  readonly seedColor: PremultipliedLinearColor
  /** 分块次数（>1 证明时间片执行；大图必须 > 1）。 */
  readonly chunks: number
}

/**
 * 跑一次 Magic Wand（时间片执行，每 ~8ms 让出主线程一次）。
 * `yieldControl`/`now` 可注入，便于单测确定性地观测分块。
 */
export async function runMagicWand(input: {
  readonly image: RgbaImage
  readonly seed: { readonly x: number; readonly y: number }
  readonly options: WandOptions
  readonly yieldControl?: () => Promise<void>
  readonly now?: () => number
  readonly chunkBudgetMs?: number
}): Promise<WandRunResult> {
  const { image, seed, options } = input
  const yieldControl = input.yieldControl ?? (() => new Promise<void>((resolve) => { setTimeout(resolve, 0) }))
  const now = input.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const budget = input.chunkBudgetMs ?? WAND_CHUNK_BUDGET_MS
  const clampedSeed = {
    x: Math.max(0, Math.min(image.width - 1, seed.x)),
    y: Math.max(0, Math.min(image.height - 1, seed.y)),
  }
  const seedColor = sampleWandColor(image, clampedSeed, options.sample)
  const test = createMatchTest(image, seedColor, options)
  let chunks = 1
  let chunkStart = now()
  const checkYield = async (): Promise<void> => {
    if (now() - chunkStart < budget) return
    await yieldControl()
    chunks += 1
    chunkStart = now()
  }
  const raster = options.contiguous
    ? await floodFillWandAsync(image, clampedSeed, test, checkYield)
    : await scanAllWandAsync(image, test, checkYield)
  return { coverage: raster, seedColor, chunks }
}

async function floodFillWandAsync(
  image: RgbaImage,
  seed: { readonly x: number; readonly y: number },
  test: (x: number, y: number) => number,
  checkYield: () => Promise<void>,
): Promise<SelectionRaster> {
  const raster = createSelectionRaster(image.width, image.height)
  const visited = new Uint8Array(image.width * image.height)
  const stack: Array<[number, number]> = [[seed.x, seed.y]]
  let rowsSinceYield = 0
  while (stack.length > 0) {
    const [sx, sy] = stack.pop()!
    if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue
    if (visited[sy * image.width + sx]) continue
    if (test(sx, sy) <= 0) continue
    let left = sx
    while (left > 0 && !visited[sy * image.width + left - 1] && test(left - 1, sy) > 0) left -= 1
    let right = sx
    while (right < image.width - 1 && !visited[sy * image.width + right + 1] && test(right + 1, sy) > 0) right += 1
    for (let x = left; x <= right; x += 1) {
      visited[sy * image.width + x] = 1
      raster.coverage[sy * image.width + x] = test(x, sy)
    }
    for (const y of [sy - 1, sy + 1]) {
      if (y < 0 || y >= image.height) continue
      for (let x = left; x <= right; x += 1) {
        if (!visited[y * image.width + x] && test(x, y) > 0) stack.push([x, y])
      }
    }
    rowsSinceYield += 1
    if (rowsSinceYield >= 8) {
      rowsSinceYield = 0
      await checkYield()
    }
  }
  return raster
}

async function scanAllWandAsync(
  image: RgbaImage,
  test: (x: number, y: number) => number,
  checkYield: () => Promise<void>,
): Promise<SelectionRaster> {
  const raster = createSelectionRaster(image.width, image.height)
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      raster.coverage[y * image.width + x] = test(x, y)
    }
    if (y % 16 === 15) await checkYield()
  }
  return raster
}

export interface WandCompositionScope {
  /** 参与 All Layers 合成的可见图像层数量（含组内）。 */
  readonly imageLayers: number
  /** 参与合成的可见组数量。 */
  readonly groupLayers: number
  /** 参与合成的可见 shape/text 层数量。 */
  readonly shapeTextLayers: number
  /** 可见但资产无法解析（`document.assets` 缺失）的图像层数量。 */
  readonly unresolvedImageLayers: number
  /** 是否仍有无法参与合成的内容（FIX-WAND-FULL-COMPOSITE 之后只剩"资产缺失"）。 */
  readonly hasExcludedContent: boolean
}

/**
 * 描述 `Source = All Layers` 的合成范围（WAND 支持边界）。
 *
 * FIX-WAND-FULL-COMPOSITE 之后，组（含嵌套）、非图像层（shape/text）、组 mask 与
 * 继承蒙版都已参与合成；唯一真实限制是图像层引用的资产在文档里缺失（无法渲染）。
 */
export function describeWandCompositionScope(document: EditorDocument): WandCompositionScope {
  let imageLayers = 0
  let groupLayers = 0
  let shapeTextLayers = 0
  let unresolvedImageLayers = 0
  const visited = new Set<string>()
  const walk = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (visited.has(id)) continue
      visited.add(id)
      const layer = document.layers[id]
      if (!layer || layer.visible === false) continue
      if (layer.type === 'image') {
        imageLayers += 1
        if (!document.assets[layer.assetId]) unresolvedImageLayers += 1
      } else if (layer.type === 'group') {
        groupLayers += 1
        walk(layer.childIds)
      } else if (layer.type === 'shape' || layer.type === 'text') {
        shapeTextLayers += 1
      }
    }
  }
  walk(document.rootLayerIds)
  return {
    imageLayers,
    groupLayers,
    shapeTextLayers,
    unresolvedImageLayers,
    hasExcludedContent: unresolvedImageLayers > 0,
  }
}

interface RasterMaskSource {
  readonly image: RgbaImage
  readonly inverted: boolean
}

/**
 * 每层的有效蒙版：`maskImages.get(layerId)`（矢量 mask 的 SVG 投影，或调用方预解码的
 * 蒙版）**优先**，否则回退到 `mask.assetId` 栅格。`mask.enabled === false` 一律不应用。
 */
function resolveLayerMask(
  layer: EditorDocument['layers'][string],
  images: ReadonlyMap<string, RgbaImage> | undefined,
  provided?: RgbaImage,
): RasterMaskSource | undefined {
  const mask = layer.mask
  if (mask && mask.enabled === false) return undefined
  if (provided) return { image: provided, inverted: mask?.inverted === true }
  return resolveRasterMask(layer, images)
}

/** 只接受栅格蒙版（`assetId`）；矢量蒙版由 `maskImages`（按 layerId）传入。 */
function resolveRasterMask(
  layer: EditorDocument['layers'][string],
  images: ReadonlyMap<string, RgbaImage> | undefined,
): RasterMaskSource | undefined {
  if (!images) return undefined
  const mask = layer.mask
  if (!mask || mask.enabled === false || !mask.assetId) return undefined
  const image = images.get(mask.assetId)
  if (!image) return undefined
  return { image, inverted: mask.inverted === true }
}

/** 把蒙版拉伸到源图像素尺寸后取覆盖度（0..255，含亮度 × alpha 与 inverted）。 */
function maskCoverageAt(
  mask: RasterMaskSource,
  sourceWidth: number,
  sourceHeight: number,
  sourceX: number,
  sourceY: number,
): number {
  const { image, inverted } = mask
  // 蒙版在 Leafer 桥里先 drawImage 拉伸到**源图像素尺寸**；fixture/常规路径尺寸一致，
  // 尺寸不同时这里用最近邻采样（与桥的平滑缩放是已知的近似差异）。
  const mx = Math.min(image.width - 1, Math.floor(((sourceX + 0.5) * image.width) / Math.max(1, sourceWidth)))
  const my = Math.min(image.height - 1, Math.floor(((sourceY + 0.5) * image.height) / Math.max(1, sourceHeight)))
  const index = (my * image.width + mx) * 4
  const level = Math.round(
    image.data[index]! * 0.2126 + image.data[index + 1]! * 0.7152 + image.data[index + 2]! * 0.0722,
  )
  const levelWithAlpha = (level * image.data[index + 3]!) / 255
  return inverted ? 255 - levelWithAlpha : levelWithAlpha
}

type Rgb = readonly [number, number, number]

/** W3C separable blend modes（输入/输出均为非预乘 0..1 通道）。 */
function blendSeparableChannel(mode: string, cb: number, cs: number): number {
  switch (mode) {
    case 'multiply': return cb * cs
    case 'screen': return cb + cs - cb * cs
    case 'overlay': return cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs)
    case 'darken': return Math.min(cb, cs)
    case 'lighten': return Math.max(cb, cs)
    case 'color-dodge': return cb === 0 ? 0 : cs === 1 ? 1 : Math.min(1, cb / (1 - cs))
    case 'color-burn': return cb === 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs)
    case 'hard-light': return cs <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs)
    case 'soft-light': {
      if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb)
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb)
      return cb + (2 * cs - 1) * (d - cb)
    }
    case 'difference': return Math.abs(cb - cs)
    case 'exclusion': return cb + cs - 2 * cb * cs
    default: return cs
  }
}

/** W3C 非可分离 blend modes（hue/saturation/color/luminosity）。 */
function blendNonSeparable(mode: string, backdrop: Rgb, source: Rgb): Rgb {
  switch (mode) {
    case 'hue': return setLuminance(setSaturation(source, saturation(backdrop)), luminance(backdrop))
    case 'saturation': return setLuminance(setSaturation(backdrop, saturation(source)), luminance(backdrop))
    case 'color': return setLuminance(source, luminance(backdrop))
    case 'luminosity': return setLuminance(backdrop, luminance(source))
    default: return source
  }
}

function luminance(color: Rgb): number {
  return 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2]
}

function saturation(color: Rgb): number {
  return Math.max(color[0], color[1], color[2]) - Math.min(color[0], color[1], color[2])
}

function clipColor(color: Rgb): Rgb {
  const lum = luminance(color)
  const min = Math.min(color[0], color[1], color[2])
  const max = Math.max(color[0], color[1], color[2])
  if (min < 0) {
    const scale = lum / (lum - min)
    return [lum + (color[0] - lum) * scale, lum + (color[1] - lum) * scale, lum + (color[2] - lum) * scale]
  }
  if (max > 1) {
    const scale = (1 - lum) / (max - lum)
    return [lum + (color[0] - lum) * scale, lum + (color[1] - lum) * scale, lum + (color[2] - lum) * scale]
  }
  return color
}

function setLuminance(color: Rgb, target: number): Rgb {
  const delta = target - luminance(color)
  return clipColor([color[0] + delta, color[1] + delta, color[2] + delta])
}

function setSaturation(color: Rgb, target: number): Rgb {
  const indices = [0, 1, 2].sort((left, right) => color[left]! - color[right]!)
  const [minIndex, midIndex, maxIndex] = indices as [number, number, number]
  const min = color[minIndex]!
  const mid = color[midIndex]!
  const max = color[maxIndex]!
  const output: [number, number, number] = [0, 0, 0]
  if (max > min) {
    output[midIndex] = ((mid - min) * target) / (max - min)
    output[maxIndex] = target
  } else {
    output[midIndex] = 0
    output[maxIndex] = 0
  }
  output[minIndex] = 0
  return output
}

/** 合并后的 blend 颜色 B(Cb, Cs)（非预乘 0..1）。normal/source-over ⇒ 源色。 */
function blendColor(mode: string, backdrop: Rgb, source: Rgb): Rgb {
  if (mode === 'normal' || mode === 'source-over') return source
  switch (mode) {
    case 'hue':
    case 'saturation':
    case 'color':
    case 'luminosity':
      return blendNonSeparable(mode, backdrop, source)
    default:
      return [0, 1, 2].map((channel) => blendSeparableChannel(mode, backdrop[channel]!, source[channel]!)) as unknown as Rgb
  }
}

/** 新建透明 RGBA 图像（预乘无关，非预乘 sRGB）。 */
export function createTransparentImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

// ---------------------------------------------------------------------------
// 全可见合成（FIX-WAND-FULL-COMPOSITE）
//
// 与 Leafer 桥逐层对齐：
// - 变换：图层局部像素坐标（0..size）→ 文档坐标的仿射矩阵；组把自身矩阵传给子层，
//   子层平移按「子层文档位置 − 直接父组位置」解释（与桥的 parentOrigin 一致）。
// - 组：子层先合成到组内透明图，再以组自身 opacity/blendMode 合成到父级；组的 mask
//   以 inheritedMask 传给后代（子层自身 mask 优先），与桥一致。
// - shape/text：可注入光栅化器（浏览器默认 canvas 2D；单测注入假实现），
//   局部图再按矩阵合成。
// - image：按资产像素采样；mask 在资产空间应用（栅格 + 矢量投影，含 inherited）。
// - 顺序：`rootLayerIds` / `childIds` 自底向上逐层合成。
// ---------------------------------------------------------------------------

/** 2D 仿射矩阵：doc = (a*x + c*y + e, b*x + d*y + f)。 */
export interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

const IDENTITY_AFFINE: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

/** m1 ∘ m2（先 m2，后 m1）。 */
function multiplyAffine(m1: Affine, m2: Affine): Affine {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  }
}

function invertAffine(m: Affine): Affine {
  const determinant = m.a * m.d - m.b * m.c
  const safe = Math.abs(determinant) < 1e-12 ? 1e-12 : determinant
  return {
    a: m.d / safe,
    b: -m.b / safe,
    c: -m.c / safe,
    d: m.a / safe,
    e: (m.c * m.f - m.d * m.e) / safe,
    f: (m.b * m.e - m.a * m.f) / safe,
  }
}

function applyAffine(m: Affine, x: number, y: number): { x: number; y: number } {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }
}

function translation(x: number, y: number): Affine {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y }
}

function scaling(x: number, y: number): Affine {
  return { a: x, b: 0, c: 0, d: y, e: 0, f: 0 }
}

function rotation(degrees: number): Affine {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }
}

function skewing(skewX: number, skewY: number): Affine {
  return { a: 1, b: Math.tan((skewY * Math.PI) / 180), c: Math.tan((skewX * Math.PI) / 180), d: 1, e: 0, f: 0 }
}

/**
 * 图层局部像素坐标 → 父级局部坐标的矩阵（与既有单层反向采样公式互逆）：
 * center = 位置 + span/2，先 R(rotation) 再 skew，局部归一化坐标按 span 缩放，
 * flip 在归一化空间镜像。
 */
function layerLocalMatrix(layer: EditorLayer, parentOrigin: { readonly x: number; readonly y: number }): Affine {
  // FIX-MASK-CHAIN：本地矩阵与投影模块共用同一实现（避免第三套公式）。
  return sharedLayerLocalMatrix(layer, parentOrigin)
}

/** This Layer：沿 parentId 链累积祖先矩阵与继承蒙版。 */
export function layerAncestry(document: EditorDocument, layerId: string): { matrix: Affine; mask: LayerMask | undefined } {
  const matrix = layerDocumentMatrix(document, layerId)
  let inheritedMask: LayerMask | undefined
  let current: EditorLayer | undefined = document.layers[layerId]
  while (current) {
    inheritedMask = current.mask ?? inheritedMask
    current = current.parentId ? document.layers[current.parentId] : undefined
  }
  return { matrix, mask: inheritedMask }
}

/** 可注入的 shape/text 光栅化器（浏览器默认 canvas 2D；单测注入假实现）。 */
export interface WandRasterizer {
  rasterizeShape(layer: ShapeLayer): RgbaImage | undefined
  rasterizeText(layer: TextLayer): RgbaImage | undefined
}

function paintColor(paint: { kind: string; color?: string }): string {
  return paint.kind === 'solid' && paint.color ? paint.color : '#000000'
}

/** 默认光栅化器：仅浏览器环境可用（`document.createElement('canvas')`）。 */
export function createBrowserWandRasterizer(): WandRasterizer | undefined {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return undefined
  return {
    rasterizeShape(layer) {
      const width = Math.max(1, Math.ceil(layer.size.width))
      const height = Math.max(1, Math.ceil(layer.size.height))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return undefined
      context.clearRect(0, 0, width, height)
      const radius = Math.max(0, Math.min(layer.radius ?? 0, Math.min(width, height) / 2))
      const path = (): void => {
        context.beginPath()
        if (layer.shape === 'ellipse') {
          context.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
        } else if (radius > 0) {
          context.roundRect(0, 0, width, height, radius)
        } else {
          context.rect(0, 0, width, height)
        }
      }
      path()
      context.fillStyle = paintColor(layer.fill)
      context.fill()
      if (layer.stroke && (layer.strokeWidth ?? 0) > 0) {
        context.strokeStyle = paintColor(layer.stroke)
        context.lineWidth = layer.strokeWidth!
        path()
        context.stroke()
      }
      return { width, height, data: context.getImageData(0, 0, width, height).data }
    },
    rasterizeText(layer) {
      const width = Math.max(1, Math.ceil(layer.size.width))
      const height = Math.max(1, Math.ceil(layer.size.height))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) return undefined
      context.clearRect(0, 0, width, height)
      context.font = `${layer.fontSize}px ${layer.fontFamily}`
      context.textBaseline = 'top'
      context.textAlign = layer.align === 'left' ? 'left' : layer.align === 'right' ? 'right' : 'center'
      context.fillStyle = paintColor(layer.fill)
      const x = layer.align === 'left' ? 0 : layer.align === 'right' ? width : width / 2
      context.fillText(layer.text, x, 0)
      return { width, height, data: context.getImageData(0, 0, width, height).data }
    },
  }
}

let cachedBrowserRasterizer: WandRasterizer | null | undefined
function resolveRasterizer(rasterizer: WandRasterizer | undefined): WandRasterizer | undefined {
  if (rasterizer) return rasterizer
  if (cachedBrowserRasterizer === undefined) cachedBrowserRasterizer = createBrowserWandRasterizer() ?? null
  return cachedBrowserRasterizer ?? undefined
}

interface CompositionContext {
  readonly document: EditorDocument
  readonly images: ReadonlyMap<string, RgbaImage>
  readonly maskImages: ReadonlyMap<string, RgbaImage> | undefined
  /** shape/text 自身矢量 mask 的"已蒙版内容"位图（按 layerId），替代默认光栅化输出。 */
  readonly layerImages: ReadonlyMap<string, RgbaImage> | undefined
  readonly rasterizer: WandRasterizer | undefined
  readonly now: () => number
  readonly budget: number
  readonly yieldControl: () => Promise<void>
  chunks: number
  chunkStart: number
  /** CLIP-RENDER-01：base 图层最终 alpha 缓存（按 baseLayerId）。 */
  readonly clippingAlpha: Map<string, RgbaImage>
}

async function maybeYield(context: CompositionContext, row: number): Promise<void> {
  if (row % 16 !== 15) return
  if (context.now() - context.chunkStart < context.budget) return
  await context.yieldControl()
  context.chunks += 1
  context.chunkStart = context.now()
}

function resolveImageMask(
  layer: ImageLayer,
  inheritedMask: LayerMask | undefined,
  images: ReadonlyMap<string, RgbaImage>,
  maskImages: ReadonlyMap<string, RgbaImage> | undefined,
): RasterMaskSource | undefined {
  const mask = layer.mask ?? inheritedMask
  if (!mask || mask.enabled === false) return undefined
  const provided = maskImages?.get(layer.id)
  if (provided) return { image: provided, inverted: mask.inverted === true }
  if (!mask.assetId) return undefined
  const image = images.get(mask.assetId)
  return image ? { image, inverted: mask.inverted === true } : undefined
}

/**
 * shape/text 子层的有效蒙版：`layer.mask ?? inheritedMask`（组蒙版继承，与图像叶层同口径）。
 *
 * - `maskImages`（准备阶段按 layerId 缓存）优先：矢量蒙版已投影为局部空间黑白位图；
 * - 回退到 `images.get(mask.assetId)`：栅格蒙版资产；
 * - `inverted`/`enabled:false` 语义与图像叶层一致。
 */
function resolveShapeTextMask(
  layer: ShapeLayer | TextLayer,
  inheritedMask: LayerMask | undefined,
  images: ReadonlyMap<string, RgbaImage>,
  maskImages: ReadonlyMap<string, RgbaImage> | undefined,
): RasterMaskSource | undefined {
  const mask = layer.mask ?? inheritedMask
  if (!mask || mask.enabled === false) return undefined
  const provided = maskImages?.get(layer.id)
  if (provided) return { image: provided, inverted: mask.inverted === true }
  if (!mask.assetId) return undefined
  const image = images.get(mask.assetId)
  return image ? { image, inverted: mask.inverted === true } : undefined
}

function resolveShapeMask(
  layer: ShapeLayer | TextLayer,
  maskImages: ReadonlyMap<string, RgbaImage> | undefined,
): RasterMaskSource | undefined {
  // 桥只对 shape/text 应用矢量 mask 的 SVG 投影；栅格 mask 不作用于 shape/text。
  const mask = layer.mask
  if (!mask || mask.enabled === false || !mask.sourceLayerId) return undefined
  const provided = maskImages?.get(layer.id)
  return provided ? { image: provided, inverted: mask.inverted === true } : undefined
}

/** W3C 合成一个源像素（source/target 均为非预乘 0..1 + alpha），返回目标 RGBA 字节。 */
function compositePixel(
  backdrop: Rgb,
  source: Rgb,
  sourceAlpha: number,
  targetAlpha: number,
  blendMode: string,
): { color: Rgb; alpha: number } {
  const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha)
  if (outAlpha <= 0) return { color: backdrop, alpha: 0 }
  const usesBlend = blendMode !== 'normal' && blendMode !== 'source-over'
  const blended = usesBlend ? blendColor(blendMode, backdrop, source) : source
  const color: Rgb = [0, 1, 2].map((channel) => {
    const mixed = sourceAlpha * (1 - targetAlpha) * source[channel]!
      + sourceAlpha * targetAlpha * blended[channel]!
      + (1 - sourceAlpha) * targetAlpha * backdrop[channel]!
    return Math.max(0, Math.min(1, mixed / outAlpha))
  }) as unknown as Rgb
  return { color, alpha: outAlpha }
}

function writePixel(target: RgbaImage, index: number, color: Rgb, alpha: number): void {
  target.data[index] = Math.round(color[0] * 255)
  target.data[index + 1] = Math.round(color[1] * 255)
  target.data[index + 2] = Math.round(color[2] * 255)
  target.data[index + 3] = Math.round(alpha * 255)
}

function readBackdrop(target: RgbaImage, index: number): { color: Rgb; alpha: number } {
  return {
    color: [target.data[index]! / 255, target.data[index + 1]! / 255, target.data[index + 2]! / 255],
    alpha: target.data[index + 3]! / 255,
  }
}

/** 图像叶层：按矩阵采样资产像素 + 资产空间 mask，再 W3C 合成（按行时间片）。 */
async function compositeImageLayer(
  context: CompositionContext,
  target: RgbaImage,
  layer: ImageLayer,
  matrix: Affine,
  mask: RasterMaskSource | undefined,
  clipAlpha?: RgbaImage,
): Promise<void> {
  const asset = context.images.get(layer.assetId)
  if (!asset) return
  for (let fromRow = 0; fromRow < target.height; fromRow += 16) {
    compositeImageRows(target, layer, asset, matrix, mask, 1, fromRow, Math.min(target.height, fromRow + 16), clipAlpha)
    await maybeYield(context, Math.min(target.height - 1, fromRow + 15))
  }
}

/** 同步行区间合成（供 composeLayerRgbaIntoDocument 的同步 API 复用）。 */
function compositeImageRows(
  target: RgbaImage,
  layer: ImageLayer,
  asset: RgbaImage,
  matrix: Affine,
  mask: RasterMaskSource | undefined,
  opacity: number,
  fromRow: number,
  toRow: number,
  clipAlpha?: RgbaImage,
): void {
  const inverse = invertAffine(matrix)
  const alphaScale = Math.max(0, Math.min(1, layer.opacity ?? 1)) * Math.max(0, Math.min(1, opacity))
  const blendMode = layer.blendMode ?? 'source-over'
  for (let y = fromRow; y < toRow; y += 1) {
    for (let x = 0; x < target.width; x += 1) {
      const point = applyAffine(inverse, x + 0.5, y + 0.5)
      const u = point.x / layer.size.width
      const v = point.y / layer.size.height
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue
      const assetX = Math.max(0, Math.min(asset.width - 1, Math.floor(u * asset.width)))
      const assetY = Math.max(0, Math.min(asset.height - 1, Math.floor(v * asset.height)))
      const assetIndex = (assetY * asset.width + assetX) * 4
      let sourceAlphaByte = asset.data[assetIndex + 3]!
      if (mask) {
        sourceAlphaByte = Math.round(sourceAlphaByte * maskCoverageAt(mask, asset.width, asset.height, assetX, assetY) / 255)
      }
      if (clipAlpha) sourceAlphaByte = Math.round(sourceAlphaByte * (clipAlpha.data[(y * clipAlpha.width + x) * 4 + 3]! / 255))
      const sourceAlpha = (sourceAlphaByte / 255) * alphaScale
      if (sourceAlpha <= 0) continue
      const index = (y * target.width + x) * 4
      const backdrop = readBackdrop(target, index)
      const pixel = compositePixel(backdrop.color, [
        asset.data[assetIndex]! / 255,
        asset.data[assetIndex + 1]! / 255,
        asset.data[assetIndex + 2]! / 255,
      ], sourceAlpha, backdrop.alpha, blendMode)
      writePixel(target, index, pixel.color, pixel.alpha)
    }
  }
}

/** 组结果（已是文档空间 RGBA）按组 opacity/blendMode 合成到父级（按行时间片）。 */
async function compositeRgbaOnto(
  context: CompositionContext,
  target: RgbaImage,
  source: RgbaImage,
  opacity: number,
  blendMode: string,
): Promise<void> {
  const alphaScale = Math.max(0, Math.min(1, opacity))
  for (let fromRow = 0; fromRow < target.height; fromRow += 16) {
    const toRow = Math.min(target.height, fromRow + 16)
    for (let y = fromRow; y < toRow; y += 1) {
      for (let x = 0; x < target.width; x += 1) {
        const index = (y * target.width + x) * 4
        const sourceAlpha = (source.data[index + 3]! / 255) * alphaScale
        if (sourceAlpha <= 0) continue
        const backdrop = readBackdrop(target, index)
        const pixel = compositePixel(backdrop.color, [
          source.data[index]! / 255,
          source.data[index + 1]! / 255,
          source.data[index + 2]! / 255,
        ], sourceAlpha, backdrop.alpha, blendMode)
        writePixel(target, index, pixel.color, pixel.alpha)
      }
    }
    await maybeYield(context, Math.min(target.height - 1, toRow - 1))
  }
}

/** shape/text 局部图按仿射矩阵合成到文档目标（按行时间片）。 */
async function compositeLocalLayer(
  context: CompositionContext,
  target: RgbaImage,
  local: RgbaImage,
  matrix: Affine,
  layer: ShapeLayer | TextLayer,
  mask: RasterMaskSource | undefined,
  clipAlpha?: RgbaImage,
): Promise<void> {
  const inverse = invertAffine(matrix)
  const alphaScale = Math.max(0, Math.min(1, layer.opacity ?? 1))
  const blendMode = layer.blendMode ?? 'source-over'
  for (let fromRow = 0; fromRow < target.height; fromRow += 16) {
    const toRow = Math.min(target.height, fromRow + 16)
    for (let y = fromRow; y < toRow; y += 1) {
      for (let x = 0; x < target.width; x += 1) {
        const point = applyAffine(inverse, x + 0.5, y + 0.5)
        if (point.x < 0 || point.y < 0 || point.x >= local.width || point.y >= local.height) continue
        const lx = Math.min(local.width - 1, Math.floor(point.x))
        const ly = Math.min(local.height - 1, Math.floor(point.y))
        const localIndex = (ly * local.width + lx) * 4
        let sourceAlphaByte = local.data[localIndex + 3]!
        if (mask) {
          sourceAlphaByte = Math.round(sourceAlphaByte * maskCoverageAt(mask, local.width, local.height, lx, ly) / 255)
        }
        if (clipAlpha) sourceAlphaByte = Math.round(sourceAlphaByte * (clipAlpha.data[(y * clipAlpha.width + x) * 4 + 3]! / 255))
        const sourceAlpha = (sourceAlphaByte / 255) * alphaScale
        if (sourceAlpha <= 0) continue
        const index = (y * target.width + x) * 4
        const backdrop = readBackdrop(target, index)
        const pixel = compositePixel(backdrop.color, [
          local.data[localIndex]! / 255,
          local.data[localIndex + 1]! / 255,
          local.data[localIndex + 2]! / 255,
        ], sourceAlpha, backdrop.alpha, blendMode)
        writePixel(target, index, pixel.color, pixel.alpha)
      }
    }
    await maybeYield(context, Math.min(target.height - 1, toRow - 1))
  }
}

/** 递归合成一组图层（根级/组内共用）。 */
/** CLIP-RENDER-01：base 图层在文档空间的最终 alpha 图（含 base mask/opacity）。 */
async function clippingAlphaFor(context: CompositionContext, baseLayerId: string): Promise<RgbaImage | undefined> {
  const cached = context.clippingAlpha.get(baseLayerId)
  if (cached) return cached
  const base = context.document.layers[baseLayerId]
  if (!base || base.visible === false) return undefined
  const alpha = createTransparentImage(context.document.canvas.width, context.document.canvas.height)
  // 先占位，避免 base 自身 clipping 链中的重复重入；循环已由 resolveClippingBase 拒绝。
  context.clippingAlpha.set(baseLayerId, alpha)
  await renderLayerList(context, alpha, [baseLayerId], IDENTITY_AFFINE, { x: 0, y: 0 }, undefined)
  return alpha
}

/** alpha 相乘（clipped layer 的最终 alpha × base 有效 alpha）。 */
function multiplyAlphaByClip(image: RgbaImage, clip: RgbaImage): void {
  const width = Math.min(image.width, clip.width)
  const height = Math.min(image.height, clip.height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * image.width + x) * 4
      const clipAlpha = clip.data[(y * clip.width + x) * 4 + 3]!
      image.data[index + 3] = Math.round(image.data[index + 3]! * clipAlpha / 255)
    }
  }
}

async function renderLayerList(
  context: CompositionContext,
  target: RgbaImage,
  layerIds: readonly string[],
  parentMatrix: Affine,
  parentOrigin: { readonly x: number; readonly y: number },
  inheritedMask: LayerMask | undefined,
): Promise<void> {
  for (const layerId of layerIds) {
    const layer = context.document.layers[layerId]
    if (!layer || layer.visible === false) continue
    const matrix = multiplyAffine(parentMatrix, layerLocalMatrix(layer, parentOrigin))
    const clipping = resolveClippingBase(context.document, layer.id)
    const clipAlpha = clipping.enabled && clipping.baseLayerId
      ? await clippingAlphaFor(context, clipping.baseLayerId)
      : undefined
    if (layer.type === 'group') {
      const groupImage = createTransparentImage(target.width, target.height)
      await renderLayerList(
        context,
        groupImage,
        layer.childIds,
        matrix,
        { x: layer.transform.x, y: layer.transform.y },
        layer.mask ?? inheritedMask,
      )
      if (clipAlpha) multiplyAlphaByClip(groupImage, clipAlpha)
      await compositeRgbaOnto(context, target, groupImage, layer.opacity ?? 1, layer.blendMode ?? 'source-over')
      continue
    }
    if (layer.type === 'image') {
      await compositeImageLayer(context, target, layer, matrix, resolveImageMask(layer, inheritedMask, context.images, context.maskImages), clipAlpha)
      continue
    }
    if (layer.type === 'shape' || layer.type === 'text') {
      const masked = context.layerImages?.get(layer.id)
      if (masked) {
        await compositeLocalLayer(context, target, masked, matrix, layer as ShapeLayer | TextLayer, undefined, clipAlpha)
        continue
      }
      const rasterizer = context.rasterizer
      if (!rasterizer) continue
      const local = layer.type === 'shape'
        ? rasterizer.rasterizeShape(layer as ShapeLayer)
        : rasterizer.rasterizeText(layer as TextLayer)
      if (!local) continue
      await compositeLocalLayer(
        context,
        target,
        local,
        matrix,
        layer as ShapeLayer | TextLayer,
        resolveShapeTextMask(layer as ShapeLayer | TextLayer, inheritedMask, context.images, context.maskImages),
        clipAlpha,
      )
    }
  }
}

/** 单图层内容按图层变换**仿射重采样**到文档尺寸（W3C 合成：opacity/mask/blendMode）。 */
export function composeLayerRgbaIntoDocument(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly asset: RgbaImage
  readonly opacity: number
  readonly target?: RgbaImage
  readonly images?: ReadonlyMap<string, RgbaImage>
  readonly maskImage?: RgbaImage
}): RgbaImage {
  const { document, layerId, asset } = input
  const layer = document.layers[layerId]
  const target = input.target ?? createTransparentImage(document.canvas.width, document.canvas.height)
  if (!layer || layer.type !== 'image') return target
  const ancestry = layerAncestry(document, layerId)
  const mask = resolveImageMask(
    layer,
    ancestry.mask,
    input.images ?? new Map([[layer.assetId, asset]]),
    input.maskImage ? new Map([[layer.id, input.maskImage]]) : undefined,
  )
  compositeImageRows(target, layer, asset, layerLocalMatrix(layer, { x: 0, y: 0 }), mask, input.opacity, 0, target.height)
  return target
}

/** CSS 颜色（#rgb/#rgba/#rrggbb/#rrggbbaa、rgb()/rgba()、少量命名色、transparent）→ RGBA。 */
function parseCssColor(value: string): { r: number; g: number; b: number; a: number } | undefined {
  const text = value.trim().toLowerCase()
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const named: Record<string, [number, number, number]> = {
    white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], green: [0, 128, 0],
    blue: [0, 0, 255], yellow: [255, 255, 0], cyan: [0, 255, 255], magenta: [255, 0, 255],
    gray: [128, 128, 128], grey: [128, 128, 128],
  }
  if (named[text]) return { r: named[text]![0], g: named[text]![1], b: named[text]![2], a: 1 }
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)
  if (hex) {
    const digits = hex[1]!
    const expand = (part: string): number => parseInt(part.length === 1 ? part + part : part, 16)
    if (digits.length === 3 || digits.length === 4) {
      return {
        r: expand(digits[0]!), g: expand(digits[1]!), b: expand(digits[2]!),
        a: digits.length === 4 ? expand(digits[3]!) / 255 : 1,
      }
    }
    if (digits.length === 6 || digits.length === 8) {
      return {
        r: expand(digits.slice(0, 2)), g: expand(digits.slice(2, 4)), b: expand(digits.slice(4, 6)),
        a: digits.length === 8 ? expand(digits.slice(6, 8)) / 255 : 1,
      }
    }
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(text)
  if (rgb) {
    return {
      r: Math.round(Number(rgb[1])), g: Math.round(Number(rgb[2])), b: Math.round(Number(rgb[3])),
      a: rgb[4] === undefined ? 1 : Number(rgb[4]),
    }
  }
  return undefined
}

/**
 * 画布背景：与 Leafer 桥 `paintColor(document.canvas.background)` 同源——
 * 只有 `solid` 会解析颜色，其它 Paint（Linear/RadialGradient、Pattern）桥一律投影为黑色，
 * 因此采样也填黑色以保持"画面可见"一致。渐变背景按定义取样不在本卡范围（已在 HANDOVER 声明）。
 */
function fillCanvasBackground(target: RgbaImage, background: EditorDocument['canvas']['background']): void {
  const solid = background.kind === 'solid' ? parseCssColor(background.color) : undefined
  const color = solid ?? { r: 0, g: 0, b: 0, a: 1 }
  const red = Math.max(0, Math.min(255, Math.round(color.r)))
  const green = Math.max(0, Math.min(255, Math.round(color.g)))
  const blue = Math.max(0, Math.min(255, Math.round(color.b)))
  const alpha = Math.max(0, Math.min(1, color.a))
  if (alpha <= 0) return
  for (let index = 0; index < target.data.length; index += 4) {
    target.data[index] = Math.round(red * alpha + target.data[index]! * (1 - alpha))
    target.data[index + 1] = Math.round(green * alpha + target.data[index + 1]! * (1 - alpha))
    target.data[index + 2] = Math.round(blue * alpha + target.data[index + 2]! * (1 - alpha))
    target.data[index + 3] = Math.round(255 * alpha + target.data[index + 3]! * (1 - alpha))
  }
}

/** 采样合成所需的资产解析器（UI 用浏览器解码；实验室探针/单测可注入）。 */
export interface WandAssetResolver {
  /** 文档资产 → 源像素（data URL / 外链解码）。 */
  loadAsset(assetId: string): Promise<RgbaImage | undefined>
  /** 生成的 SVG/PNG data URL → 源像素（矢量蒙版投影）。 */
  loadDataUrl(dataUrl: string): Promise<RgbaImage | undefined>
}

export interface PreparedWandComposition {
  readonly images: Map<string, RgbaImage>
  readonly maskImages: Map<string, RgbaImage>
  /** shape/text 自身矢量 mask 的"已蒙版内容"位图（按 layerId）。 */
  readonly layerImages: Map<string, RgbaImage>
}

/** E2-EXPORT-01：合成所需资源缺失（导出据此失败，避免"静默缺层导出成功"）。 */
export type WandMissingResourceKind = 'asset' | 'mask-asset' | 'mask-source' | 'vector-mask'

export interface WandMissingResource {
  readonly kind: WandMissingResourceKind
  readonly layerId?: string
  readonly assetId?: string
  readonly referenceId?: string
}

/**
 * 收集并解码 All Layers / This Layer 采样所需的图像与蒙版（含组递归与继承蒙版）。
 *
 * 与渲染桥一致：图像叶层的有效蒙版 = 自身 mask ?? 最近祖先组 mask；矢量 mask 用
 * `createVectorMaskDataUrl`（以叶层为目标）投影后解码。`layerIds` 给出时为 This Layer。
 */
export async function prepareWandCompositionAssets(
  document: EditorDocument,
  resolver: WandAssetResolver,
  layerIds?: readonly string[],
  onMissing?: (missing: WandMissingResource) => void,
): Promise<PreparedWandComposition> {
  const leaves = layerIds
    ? layerIds.flatMap((layerId) => thisLayerLeaf(document, layerId))
    : visibleImageLeaves(document, document.rootLayerIds)
  const images = new Map<string, RgbaImage>()
  const maskImages = new Map<string, RgbaImage>()
  const layerImages = new Map<string, RgbaImage>()
  for (const { layer, mask, maskOwner } of leaves) {
    if (layer.type === 'image' && !images.has(layer.assetId)) {
      const assetImage = await resolver.loadAsset(layer.assetId)
      if (assetImage) images.set(layer.assetId, assetImage)
      else onMissing?.({ kind: 'asset', layerId: layer.id, assetId: layer.assetId })
    }
    if (!mask || mask.enabled === false) continue
    if (layer.type === 'image') {
      if (mask.sourceLayerId) {
        const sourceLayer = document.layers[mask.sourceLayerId]
        const dataUrl = sourceLayer ? createVectorMaskDataUrl(document, layer, sourceLayer) : undefined
        const vectorImage = dataUrl ? await resolver.loadDataUrl(dataUrl) : undefined
        if (vectorImage) maskImages.set(layer.id, vectorImage)
        else onMissing?.({ kind: sourceLayer ? 'vector-mask' : 'mask-source', layerId: layer.id, referenceId: mask.sourceLayerId })
      } else if (mask.assetId) {
        const maskImage = images.get(mask.assetId) ?? await resolver.loadAsset(mask.assetId)
        if (!maskImage) onMissing?.({ kind: 'mask-asset', layerId: layer.id, assetId: mask.assetId })
        if (maskImage) {
          if (!images.has(mask.assetId)) images.set(mask.assetId, maskImage)
          if (maskOwner) {
            // FIX-MASK-GEOMETRY：继承的组栅格蒙版按共享投影矩阵投影到叶层资产像素空间。
            const asset = document.assets[layer.assetId]
            const projection = createLayerMaskProjection({
              document,
              maskOwnerId: maskOwner.id,
              leafId: layer.id,
              maskWidth: maskImage.width,
              maskHeight: maskImage.height,
              leafWidth: Math.max(1, Math.round(asset?.width ?? layer.size.width)),
              leafHeight: Math.max(1, Math.round(asset?.height ?? layer.size.height)),
            })
            maskImages.set(layer.id, projectMaskIntoLeafSpace(projection, maskImage))
          }
        }
      }
      continue
    }
    // shape/text：自身矢量 mask 走 layerImages（下方循环烘焙）；这里只补"继承的组蒙版"。
    if (mask.sourceLayerId && mask !== layer.mask) {
      const sourceLayer = document.layers[mask.sourceLayerId]
      const dataUrl = sourceLayer ? createLayerMaskDataUrl(layer, sourceLayer) : undefined
      const vectorImage = dataUrl ? await resolver.loadDataUrl(dataUrl) : undefined
      if (vectorImage) maskImages.set(layer.id, vectorImage)
      else onMissing?.({ kind: sourceLayer ? 'vector-mask' : 'mask-source', layerId: layer.id, referenceId: mask.sourceLayerId })
    } else if (mask.assetId) {
      const maskImage = images.get(mask.assetId) ?? await resolver.loadAsset(mask.assetId)
      if (!maskImage) onMissing?.({ kind: 'mask-asset', layerId: layer.id, assetId: mask.assetId })
      if (maskImage) {
        if (!images.has(mask.assetId)) images.set(mask.assetId, maskImage)
        if (maskOwner) {
          // 继承的组栅格蒙版：共享投影矩阵投影到叶层像素空间（与 maskImages 的 layerId 口径一致）。
          const projection = createLayerMaskProjection({
            document,
            maskOwnerId: maskOwner.id,
            leafId: layer.id,
            maskWidth: maskImage.width,
            maskHeight: maskImage.height,
            leafWidth: Math.max(1, Math.round(layer.size.width)),
            leafHeight: Math.max(1, Math.round(layer.size.height)),
          })
          maskImages.set(layer.id, projectMaskIntoLeafSpace(projection, maskImage))
        }
      }
    }
  }
  // shape/text 自身的矢量 mask：与桥同源（createVectorMaskedLayerDataUrl）解码为
  // "已蒙版内容"位图，composer 直接按图层矩阵合成。
  for (const layer of visibleLayerList(document, document.rootLayerIds)) {
    if (layer.type !== 'shape' && layer.type !== 'text') continue
    const mask = layer.mask
    if (!mask || mask.enabled === false || !mask.sourceLayerId) continue
    const sourceLayer = document.layers[mask.sourceLayerId]
    if (!sourceLayer || (sourceLayer.type !== 'shape' && sourceLayer.type !== 'text')) {
      onMissing?.({ kind: 'mask-source', layerId: layer.id, referenceId: mask.sourceLayerId })
      continue
    }
    const dataUrl = createVectorMaskedLayerDataUrl(layer, sourceLayer, mask.inverted === true)
    const image = dataUrl ? await resolver.loadDataUrl(dataUrl) : undefined
    if (image) layerImages.set(layer.id, image)
    else onMissing?.({ kind: 'vector-mask', layerId: layer.id, referenceId: mask.sourceLayerId })
  }
  return { images, maskImages, layerImages }
}

/** 可见图层列表（递归，供 shape/text mask 收集；隐藏剪枝）。 */
function visibleLayerList(document: EditorDocument, rootIds: readonly string[]): EditorLayer[] {
  const result: EditorLayer[] = []
  const visited = new Set<string>()
  const walk = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (visited.has(id)) continue
      visited.add(id)
      const layer = document.layers[id]
      if (!layer || layer.visible === false) continue
      result.push(layer)
      if (layer.type === 'group') walk(layer.childIds)
    }
  }
  walk(rootIds)
  return result
}

type ImageLeaf = { layer: ImageLayer | ShapeLayer | TextLayer; mask?: LayerMask; maskOwner?: EditorLayer }

function visibleImageLeaves(document: EditorDocument, rootIds: readonly string[]): ImageLeaf[] {
  const leaves: ImageLeaf[] = []
  const visited = new Set<string>()
  const walk = (
    ids: readonly string[],
    inheritedMask: LayerMask | undefined,
    maskOwner: EditorLayer | undefined,
  ): void => {
    for (const id of ids) {
      if (visited.has(id)) continue
      visited.add(id)
      const layer = document.layers[id]
      if (!layer || layer.visible === false) continue
      if (layer.type === 'image' || layer.type === 'shape' || layer.type === 'text') {
        leaves.push({
          layer,
          mask: layer.mask ?? inheritedMask,
          maskOwner: layer.mask ? undefined : maskOwner,
        })
      } else if (layer.type === 'group') {
        walk(
          layer.childIds,
          layer.mask ?? inheritedMask,
          layer.mask ? layer : maskOwner,
        )
      }
    }
  }
  walk(rootIds, undefined, undefined)
  return leaves
}

function thisLayerLeaf(document: EditorDocument, layerId: string): ImageLeaf[] {
  const layer = document.layers[layerId]
  if (!layer || layer.type !== 'image') return []
  let mask = layer.mask
  let parentId = layer.parentId
  const visited = new Set<string>([layer.id])
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId)
    const parent = document.layers[parentId]
    if (!parent) break
    mask = mask ?? parent.mask
    parentId = parent.parentId
  }
  return [{ layer, mask }]
}

/**
 * 从**文档模型**合成采样图像（全部可见内容：图像层、组递归、shape/text）。
 * 时间片执行：每 16 行检查预算，大图不阻塞 UI。返回分块次数以便观测。
 */
export async function composeDocumentImage(input: {
  readonly document: EditorDocument
  readonly images: ReadonlyMap<string, RgbaImage>
  readonly layerIds?: readonly string[]
  readonly maskImages?: ReadonlyMap<string, RgbaImage>
  /** shape/text 自身矢量 mask 的"已蒙版内容"位图（按 layerId）。 */
  readonly layerImages?: ReadonlyMap<string, RgbaImage>
  readonly rasterizer?: WandRasterizer
  readonly yieldControl?: () => Promise<void>
  readonly now?: () => number
  readonly chunkBudgetMs?: number
  /** CLIP-RASTER-01：离屏裁剪纹理需要透明背景。 */
  readonly background?: 'document' | 'transparent'
}): Promise<{ image: RgbaImage; chunks: number }> {
  const { document, images } = input
  const yieldControl = input.yieldControl ?? (() => new Promise<void>((resolve) => { setTimeout(resolve, 0) }))
  const now = input.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const target = createTransparentImage(document.canvas.width, document.canvas.height)
  const context: CompositionContext = {
    document,
    images,
    maskImages: input.maskImages,
    layerImages: input.layerImages,
    rasterizer: resolveRasterizer(input.rasterizer),
    now,
    budget: input.chunkBudgetMs ?? WAND_CHUNK_BUDGET_MS,
    yieldControl,
    chunks: 1,
    chunkStart: now(),
    clippingAlpha: new Map(),
  }
  if (input.layerIds) {
    // This Layer：只取目标层，不填画布背景（与"只取该层内容"语义一致）。
    for (const layerId of input.layerIds) {
      const layer = document.layers[layerId]
      if (!layer || layer.visible === false || layer.type !== 'image') continue
      const ancestry = layerAncestry(document, layerId)
      const clipping = resolveClippingBase(document, layer.id)
      const clipAlpha = clipping.enabled && clipping.baseLayerId ? await clippingAlphaFor(context, clipping.baseLayerId) : undefined
      await compositeImageLayer(context, target, layer, ancestry.matrix, resolveImageMask(layer, ancestry.mask, images, input.maskImages), clipAlpha)
    }
    return { image: target, chunks: context.chunks }
  }
  // All Layers：与渲染器一致，先按 `document.canvas.background` 铺底，再合成全部可见内容。
  if (input.background !== 'transparent') fillCanvasBackground(target, document.canvas.background)
  await renderLayerList(context, target, document.rootLayerIds, IDENTITY_AFFINE, { x: 0, y: 0 }, undefined)
  return { image: target, chunks: context.chunks }
}

/** RGBA 图像 → PNG data URL（统一编码器；裁剪纹理与派生 alpha 输出共用）。 */
export async function encodeRgbaImagePng(image: RgbaImage): Promise<string | undefined> {
  const put = (context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void => {
    context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    if (!context) return undefined
    put(context)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  }
  if (typeof globalThis.document === 'undefined') return undefined
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) return undefined
  put(context)
  return canvas.toDataURL('image/png')
}
