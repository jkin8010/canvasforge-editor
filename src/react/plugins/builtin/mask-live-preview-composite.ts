/**
 * MASK-LIVE-PREVIEW-01：Mask Editor 实时预览的纯逻辑（无 DOM/Canvas 依赖，便于 golden 单测）。
 *
 * 合成语义与导出/Leafer 一致：**原图 RGB 保持不变**，Alpha = 原图 Alpha × Mask 亮度/255
 * （Mask 灰度白=可见、黑=透明；`inverted` 时取反）。
 */

export interface MaskPreviewRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 把 Mask 编辑器 viewport（`data-canvasforge-viewport` = zoom,panX,panY）换算成 body 内绝对定位矩形。 */
export function maskPreviewRect(input: {
  readonly zoom: number
  readonly panX: number
  readonly panY: number
  readonly documentWidth: number
  readonly documentHeight: number
  readonly viewportRect: { readonly left: number; readonly top: number }
  readonly bodyRect: { readonly left: number; readonly top: number }
}): MaskPreviewRect {
  const zoom = Number.isFinite(input.zoom) && input.zoom > 0 ? input.zoom : 1
  return {
    x: input.viewportRect.left - input.bodyRect.left + input.panX,
    y: input.viewportRect.top - input.bodyRect.top + input.panY,
    width: Math.max(1, input.documentWidth * zoom),
    height: Math.max(1, input.documentHeight * zoom),
  }
}

/** 灰度亮度（0–255，alpha 加权）→ Mask 覆盖度 255 = 不透明。 */
export function maskLuminanceToCoverage(mask: Uint8ClampedArray, offset: number, inverted: boolean): number {
  const alpha = mask[offset + 3]! / 255
  const luminance = (0.2126 * mask[offset]! + 0.7152 * mask[offset + 1]! + 0.0722 * mask[offset + 2]!) * alpha
  const value = Math.max(0, Math.min(255, Math.round(luminance)))
  return inverted ? 255 - value : value
}

/**
 * 预览背景：`transparent` 表示保留透明（由 CSS 棋盘垫底），其余模式把结果**烙进**像素。
 *
 * 复用引擎的 `BackgroundPreviewMode`，避免为"检查底色"发明第二套概念。
 */
export interface MaskPreviewBackdrop {
  readonly mode: import('../../../engine/types.js').BackgroundPreviewMode
  /** `custom-color` 使用的 `#rrggbb`。 */
  readonly color?: string
}

/** 解析 `#rgb` / `#rrggbb` 为 RGB 分量；无法解析返回 `undefined`（不静默当黑色）。 */
export function parseHexColor(value: string | undefined): readonly [number, number, number] | undefined {
  if (typeof value !== 'string') return undefined
  const hex = value.trim().replace(/^#/, '')
  if (hex.length === 3) {
    const [r, g, b] = [...hex].map((character) => parseInt(character + character, 16))
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r!, g!, b!] : undefined
  }
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : undefined
  }
  return undefined
}

/** 把背景色解析成 RGB；`transparent` / `document` / `custom-image` 等返回 `undefined`（不填底）。 */
export function resolveBackdropColor(backdrop: MaskPreviewBackdrop | undefined): readonly [number, number, number] | undefined {
  if (!backdrop) return undefined
  switch (backdrop.mode) {
    case 'black': return [0, 0, 0]
    case 'white': return [255, 255, 255]
    case 'custom-color': return parseHexColor(backdrop.color)
    default: return undefined
  }
}

/**
 * 原图 × Mask → 直出像素（RGB 保持原图，Alpha 相乘）。
 * 返回新数组，不修改入参；长度不足时按 0 覆盖度处理。
 *
 * 传入 `backdrop` 且能解析出颜色时，按 **source-over** 公式把结果合成到该底色上
 * （预览用的"换底检查"，不改变文档像素）。不传时行为与此前完全一致（保留透明）。
 */
export function compositeMaskPreviewPixels(
  source: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  inverted = false,
  backdrop?: MaskPreviewBackdrop,
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(source.length)
  const background = resolveBackdropColor(backdrop)
  for (let offset = 0; offset + 3 < source.length; offset += 4) {
    const coverage = offset + 3 < mask.length ? maskLuminanceToCoverage(mask, offset, inverted) : 0
    const alpha = Math.round((source[offset + 3]! * coverage) / 255)
    if (!background) {
      output[offset] = source[offset]!
      output[offset + 1] = source[offset + 1]!
      output[offset + 2] = source[offset + 2]!
      output[offset + 3] = alpha
      continue
    }
    // source-over：结果 = 前景 × a + 背景 × (1 - a)。
    const ratio = alpha / 255
    output[offset] = Math.round(source[offset]! * ratio + background[0] * (1 - ratio))
    output[offset + 1] = Math.round(source[offset + 1]! * ratio + background[1] * (1 - ratio))
    output[offset + 2] = Math.round(source[offset + 2]! * ratio + background[2] * (1 - ratio))
    output[offset + 3] = 255
  }
  return output
}

/**
 * MASK-PREVIEW-02：多图层文档合成。
 *
 * 此前的预览只把**当前图层**的原图 × Mask 画出来，因此在多图层文档里，
 * 被抠掉的部分会直接露出棋盘，而不是露出下层图层——这与"抠完看着是什么样"不符。
 *
 * 这里把"主体"与"背景"拆开：
 * - `foreground`：当前图层原图（乘 Mask 后可见）；
 * - `background`：文档在**该图层可见的情况下**的整体合成（由宿主提供）。
 *
 * 合成顺序与 Canvas `source-over` 一致：先铺背景，再叠前景。
 * 若调用方只给了前景（`background` 为 `undefined`），行为与旧实现完全一致。
 */
export function compositeMaskPreviewOntoDocument(
  foreground: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  background: Uint8ClampedArray | undefined,
  inverted = false,
  backdrop?: MaskPreviewBackdrop,
): Uint8ClampedArray {
  const cutout = compositeMaskPreviewPixels(foreground, mask, inverted)
  if (!background || background.length !== cutout.length) {
    // 没有背景（或尺寸不匹配）时退化为旧行为，避免画出错位的图。
    return backdrop
      ? compositeMaskPreviewPixels(foreground, mask, inverted, backdrop)
      : cutout
  }

  const output = new Uint8ClampedArray(cutout.length)
  const backgroundColor = resolveBackdropColor(backdrop)
  for (let offset = 0; offset + 3 < cutout.length; offset += 4) {
    const alpha = cutout[offset + 3]! / 255
    if (alpha <= 0) {
      // 完全被抠掉 ⇒ 露出下层文档。
      if (backgroundColor) {
        output[offset] = backgroundColor[0]
        output[offset + 1] = backgroundColor[1]
        output[offset + 2] = backgroundColor[2]
        output[offset + 3] = 255
      } else {
        output[offset] = background[offset]!
        output[offset + 1] = background[offset + 1]!
        output[offset + 2] = background[offset + 2]!
        output[offset + 3] = background[offset + 3]!
      }
      continue
    }
    // source-over：前景叠在背景（或指定底色）上。
    const base = backgroundColor
      ? [backgroundColor[0], backgroundColor[1], backgroundColor[2], 255]
      : [background[offset]!, background[offset + 1]!, background[offset + 2]!, background[offset + 3]!]
    // 先让背景本身按 alpha 混合到不透明底，再叠前景（避免双重透明导致偏色）。
    const baseAlpha = base[3]! / 255
    for (let channel = 0; channel < 3; channel += 1) {
      const backgroundChannel = base[channel]! * baseAlpha
      output[offset + channel] = Math.round(
        cutout[offset + channel]! * alpha + backgroundChannel * (1 - alpha),
      )
    }
    output[offset + 3] = Math.max(cutout[offset + 3]!, base[3]!)
  }
  return output
}
