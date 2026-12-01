import type { EditorDocument, EditorLayer, ShapeLayer, TextLayer } from '../../core/index.js'

/**
 * 矢量蒙版（`mask.sourceLayerId`）的 SVG 投影纯函数（CUT/WAND 系列）。
 *
 * 为什么投影成 SVG：Leafer 的渲染契约不暴露 vector-mask clip path，而栅格蒙版路径
 * 已经用 `applyRasterMaskPreview` 统一处理。把链接的兄弟图层投影成一张**同尺寸** SVG
 * 蒙版，就能让浏览器合成器以与栅格蒙版一致的方式渲染；文档里仍然保留
 * `sourceLayerId`，所以这只是渲染投影、非破坏、可继续编辑。
 *
 * 本模块与渲染器解耦（无 Leafer/DOM 依赖）：Leafer 桥与魔棒采样（`maskImages`）共用
 * 同一份投影，避免两套几何规则。
 */

/** SVG 数值：有限数保留 3 位小数（与既有渲染输出逐字一致），非有限数退化为 0。 */
export function svgNumber(value: number): string {
  return Number.isFinite(value) ? Number(value.toFixed(3)).toString() : '0'
}

export function escapeSvg(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    if (character === '&') return '&amp;'
    if (character === '<') return '&lt;'
    if (character === '>') return '&gt;'
    if (character === '"') return '&quot;'
    return '&apos;'
  })
}

/**
 * 目标图像层 + 链接的 shape/text 源图层 ⇒ 同尺寸黑白 SVG 蒙版 data URL。
 *
 * 尺寸 = 目标图层资产尺寸（与渲染一致）；源图层几何按目标资产/图层尺寸缩放，
 * 并保留 translate/rotate/scale(flip)；旋转与 Leafer 一致按左上原点（pivot 被忽略）。
 */
export function createVectorMaskDataUrl(
  document: EditorDocument,
  target: EditorLayer,
  source: EditorLayer,
  inverted = false,
): string | undefined {
  if (source.type !== 'shape' && source.type !== 'text') return undefined
  const asset = target.type === 'image' ? document.assets[target.assetId] : undefined
  const width = Math.max(1, Math.round(asset?.width ?? target.size.width))
  const height = Math.max(1, Math.round(asset?.height ?? target.size.height))
  const scaleX = width / Math.max(1, target.size.width)
  const scaleY = height / Math.max(1, target.size.height)
  const x = (source.transform.x - target.transform.x) * scaleX
  const y = (source.transform.y - target.transform.y) * scaleY
  const sourceWidth = source.size.width * Math.abs(source.transform.scaleX) * scaleX
  const sourceHeight = source.size.height * Math.abs(source.transform.scaleY) * scaleY
  const transform = `translate(${svgNumber(x)} ${svgNumber(y)}) rotate(${svgNumber(source.transform.rotation)}) scale(${source.transform.flipX ? -1 : 1} ${source.transform.flipY ? -1 : 1})`
  const content = source.type === 'text'
    ? `<text x="0" y="${svgNumber(sourceHeight * 0.8)}" font-family="${escapeSvg(source.fontFamily)}" font-size="${svgNumber(source.fontSize * Math.abs(source.transform.scaleY) * scaleY)}" fill="${inverted ? 'black' : 'white'}">${escapeSvg(source.text)}</text>`
    : source.shape === 'ellipse'
      ? `<ellipse cx="${svgNumber(sourceWidth / 2)}" cy="${svgNumber(sourceHeight / 2)}" rx="${svgNumber(sourceWidth / 2)}" ry="${svgNumber(sourceHeight / 2)}" fill="${inverted ? 'black' : 'white'}"/>`
      : `<rect width="${svgNumber(sourceWidth)}" height="${svgNumber(sourceHeight)}" rx="${svgNumber((source.radius ?? 0) * Math.min(scaleX, scaleY))}" fill="${inverted ? 'black' : 'white'}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${inverted ? 'white' : 'black'}"/><g transform="${transform}">${content}</g></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** 与桥一致的纯色投影：非 solid 一律黑（渲染器当前只支持纯色背景/填充投影）。 */
export function paintColor(paint: { kind: string; color?: string }): string {
  return paint.kind === 'solid' && paint.color ? paint.color : '#000000'
}

/**
 * 把文档的 `Paint` 转成 Leafer 可渲染的填充值。
 *
 * ## 为什么需要它
 *
 * Leafer 的 `fill` 既接受颜色字符串，也接受渐变对象。原先所有填充都被
 * `paintColor` 压成字符串，于是渐变/花纹落到形状图层上会变成纯黑——
 * 用户看到的是"选了渐变，结果一片黑"，比没有这个选项更糟。
 *
 * 线性渐变用角度换算出的单位向量给 `from`/`to`；径向渐变把归一化圆心
 * 与半径映射成 Leafer 的 `from`/`to`。都不认识的类型退回纯色，
 * 至少不会是黑的。
 */
export interface LeaferGradientStop { offset: number; color: string }

export function paintToLeaferFill(
  paint: {
    kind: string
    color?: string
    angle?: number
    center?: { x: number; y: number }
    radius?: number
    stops?: readonly { offset: number; color: string }[]
    /** 图案填充的资产 id 与重复方式。 */
    assetId?: string
    repeat?: 'repeat' | 'repeat-x' | 'repeat-y' | 'no-repeat'
  },
  /** 把资产 id 解析成可加载的 URL（图案填充必需）。 */
  resolveAssetUrl?: (assetId: string) => string | undefined,
): string | Record<string, unknown> {
  if (paint.kind === 'solid') return paintColor(paint)

  /*
   * 图案填充。
   *
   * Leafer 没有 `type: 'pattern'`——图案就是"用图片做填充"，靠 `type: 'image'`
   * 加 `mode` 控制平铺方式（见官方文档 `examples/property/fill/image/repeat.ts`）。
   * 文档模型里的 `repeat` 与 Leafer 的 `mode` 语义一致，直接映射即可；
   * `no-repeat` 对应 Leafer 的 `clip`（不缩放、裁剪到区域内）。
   */
  if (paint.kind === 'pattern') {
    const url = paint.assetId ? resolveAssetUrl?.(paint.assetId) : undefined
    if (!url) return '#000000'
    /*
     * Leafer 只有 `normal | cover | fit | stretch | clip | repeat` 六种 mode
     * （见 `reference/UI/paint/image.md`），**没有 repeat-x / repeat-y**。
     * 传不认识的值不会被拒绝，而是退回默认的 cover —— 那正是之前图案看起来
     * "铺满了但不像平铺"的原因。
     *
     * 单向平铺在 Leafer 里无法直接表达，这里退化成双向 repeat：
     * 比静默变成 cover 更接近用户预期。
     */
    const mode = paint.repeat === 'no-repeat' ? 'clip' : 'repeat'
    return { type: 'image', url, mode }
  }

  const stops = (paint.stops ?? []).map((stop) => ({ offset: stop.offset, color: stop.color }))
  const fallback = stops[0]?.color ?? '#000000'
  if (stops.length < 2) return fallback

  /*
   * 端点必须写成 `{ type: 'percent', x, y }`，取值 0–1。
   *
   * 这是 Leafer 的约定（见官方文档 `examples/property/fill/radial/from.ts`）。
   * 传裸 `{ x, y }` 或像素坐标它不会报错，而是直接渲染成黑色——
   * 之前渐变一直黑就是这个原因。
   */
  if (paint.kind === 'linear-gradient') {
    // CSS 角度：0° 向上、90° 向右；换算成穿过中心的单位向量。
    const radians = ((paint.angle ?? 0) * Math.PI) / 180
    const dx = Math.sin(radians) / 2
    const dy = -Math.cos(radians) / 2
    return {
      type: 'linear',
      from: { type: 'percent', x: 0.5 - dx, y: 0.5 - dy },
      to: { type: 'percent', x: 0.5 + dx, y: 0.5 + dy },
      stops,
    }
  }

  if (paint.kind === 'radial-gradient') {
    const center = paint.center ?? { x: 0.5, y: 0.5 }
    const radius = Math.max(0.01, paint.radius ?? 0.5)
    return {
      type: 'radial',
      from: { type: 'percent', x: center.x, y: center.y },
      to: { type: 'percent', x: Math.min(1, center.x + radius), y: Math.min(1, center.y + radius) },
      stops,
    }
  }

  // 其它未知类型：用首个停靠色兜底，避免渲染成黑块。
  return fallback
}


/**
 * 投影后的描边宽度：SVG 是**资产像素尺寸**（`assetWidth`），随后作为 `ui.Image`
 * 以 `layer.size` + `layer.transform.scale` 渲染；因此只按几何比例
 * `assetWidth / layer.size.width` 换算，**不得**再乘 `transform.scale`（否则会被
 * Leafer 的对象变换二次放大）。0/未定义返回 undefined。
 */
export function projectedStrokeWidth(
  strokeWidth: number | undefined,
  assetWidth: number,
  layerWidth: number,
): number | undefined {
  if (strokeWidth === undefined || !(strokeWidth > 0)) return undefined
  const ratio = assetWidth / Math.max(1e-6, layerWidth)
  return strokeWidth * ratio
}

/**
 * 目标 shape 的描边投影：`stroke` + `stroke-width`。线宽只按资产/图层尺寸比例换算
 * （见 `projectedStrokeWidth`，常见等尺寸时即 `strokeWidth`）；无 stroke 或 0/未定义不输出。
 */
function shapeStrokeAttributes(target: ShapeLayer, assetWidth: number): string {
  const strokeWidth = projectedStrokeWidth(target.strokeWidth, assetWidth, target.size.width)
  if (!target.stroke || strokeWidth === undefined) return ''
  return ` stroke="${escapeSvg(paintColor(target.stroke))}" stroke-width="${svgNumber(strokeWidth)}"`
}

/** shape/text 的可见内容（无蒙版）：fill + stroke / 文本 fill。 */
/**
 * 把 Paint 转成 SVG 的填充引用。
 *
 * 形状与文本最终是**外链 SVG 图片**渲染的，Leafer 的 `object.fill` 不参与这条路径。
 * 所以渐变必须落成 SVG 的 `<linearGradient>` / `<radialGradient>` 定义，
 * 否则 `paintColor` 只会给出纯色，渐变用户看到的就是一片黑。
 */
function paintSvgFill(
  paint: {
    kind: string
    color?: string
    angle?: number
    center?: { x: number; y: number }
    radius?: number
    stops?: readonly { offset: number; color: string }[]
    assetId?: string
  },
  width: number,
  height: number,
  resolveAssetUrl?: (assetId: string) => { url: string; width: number; height: number } | undefined,
): { defs: string; fill: string } {
  /*
   * 图案填充。
   *
   * 带选区的形状走的是 SVG 投影（`createVectorMaskedLayerDataUrl`），
   * 不走 Leafer 的 ImagePaint。之前这里只有纯色和渐变两条分支，
   * 图案就落到了 `paintColor` 的兜底黑色——这就是"填了花纹却是黑的"。
   *
   * SVG 里的等价物是 `<pattern>` 里贴一张 `<image>`。
   */
  if (paint.kind === 'pattern') {
    const asset = paint.assetId ? resolveAssetUrl?.(paint.assetId) : undefined
    if (!asset) return { defs: '', fill: '#000000' }
    const tileWidth = Math.max(1, asset.width)
    const tileHeight = Math.max(1, asset.height)
    return {
      defs: `<defs><pattern id="canvasforgeFillPattern" patternUnits="userSpaceOnUse" width="${svgNumber(tileWidth)}" height="${svgNumber(tileHeight)}"><image href="${escapeSvg(asset.url)}" width="${svgNumber(tileWidth)}" height="${svgNumber(tileHeight)}" preserveAspectRatio="none"/></pattern></defs>`,
      fill: 'url(#canvasforgeFillPattern)',
    }
  }

  const stops = paint.stops ?? []
  if (paint.kind !== 'linear-gradient' && paint.kind !== 'radial-gradient') {
    return { defs: '', fill: escapeSvg(paintColor(paint)) }
  }
  if (stops.length < 2) {
    return { defs: '', fill: escapeSvg(stops[0]?.color ?? '#000000') }
  }
  const stopTags = stops
    .map((stop) => `<stop offset="${svgNumber(stop.offset)}" stop-color="${escapeSvg(stop.color)}"/>`)
    .join('')
  const id = 'canvasforgeFillGradient'

  if (paint.kind === 'linear-gradient') {
    // CSS 角度（0° 向上、90° 向右）换算成穿过盒子中心的一条线。
    const radians = ((paint.angle ?? 0) * Math.PI) / 180
    const dx = (Math.sin(radians) * Math.max(width, height)) / 2
    const dy = (-Math.cos(radians) * Math.max(width, height)) / 2
    const cx = width / 2
    const cy = height / 2
    return {
      defs: `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${svgNumber(cx - dx)}" y1="${svgNumber(cy - dy)}" x2="${svgNumber(cx + dx)}" y2="${svgNumber(cy + dy)}">${stopTags}</linearGradient></defs>`,
      fill: `url(#${id})`,
    }
  }

  const center = paint.center ?? { x: 0.5, y: 0.5 }
  const radius = Math.max(0.01, paint.radius ?? 0.5) * Math.max(width, height)
  return {
    defs: `<defs><radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${svgNumber(center.x * width)}" cy="${svgNumber(center.y * height)}" r="${svgNumber(radius)}">${stopTags}</radialGradient></defs>`,
    fill: `url(#${id})`,
  }
}

function layerContentSvg(
  target: ShapeLayer | TextLayer,
  width: number,
  height: number,
  resolveAssetUrl?: (assetId: string) => { url: string; width: number; height: number } | undefined,
): string {
  if (target.type === 'text') {
    const textFill = paintSvgFill(target.fill, width, height, resolveAssetUrl)
    return `${textFill.defs}<text x="0" y="${svgNumber(height * 0.8)}" font-family="${escapeSvg(target.fontFamily)}" font-size="${svgNumber(target.fontSize)}" fill="${textFill.fill}">${escapeSvg(target.text)}</text>`
  }
  const stroke = shapeStrokeAttributes(target, width)
  const fill = paintSvgFill(target.fill, width, height, resolveAssetUrl)
  /*
   * 路径形状：套索等不规则选区会被追踪成多边形点集，存成 `pathData`。
   * 只有 SVG 能画它——Leafer 原生分支只认 Rect/Ellipse。
   */
  if (target.shape === 'path' && target.pathData) {
    return `${fill.defs}<path d="${escapeSvg(target.pathData)}" fill="${fill.fill}"${stroke}/>`
  }
  if (target.shape === 'ellipse') {
    return `${fill.defs}<ellipse cx="${svgNumber(width / 2)}" cy="${svgNumber(height / 2)}" rx="${svgNumber(width / 2)}" ry="${svgNumber(height / 2)}" fill="${fill.fill}"${stroke}/>`
  }
  return `${fill.defs}<rect width="${svgNumber(width)}" height="${svgNumber(height)}" rx="${svgNumber(target.radius ?? 0)}" fill="${fill.fill}"${stroke}/>`
}

/**
 * 无蒙版的目标 shape/text 投影（供栅格蒙版路径：先投影内容，再走 `applyRasterMaskPreview`
 * 与图像叶层完全相同的像素算法）。保留 fill、stroke/strokeWidth、radius/ellipse/text。
 */
export function createVectorLayerDataUrl(
  target: ShapeLayer | TextLayer,
  resolveAssetUrl?: (assetId: string) => { url: string; width: number; height: number } | undefined,
): string | undefined {
  const width = Math.max(1, Math.round(target.size.width))
  const height = Math.max(1, Math.round(target.size.height))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${layerContentSvg(target, width, height, resolveAssetUrl)}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * shape/text 目标的**黑白蒙版投影**（局部像素空间）：组蒙版继承到 shape/text 子层时，
 * 采样准备需要与图像叶层 `maskImages` 同口径的位图。几何与
 * `createVectorMaskedLayerDataUrl` 的 mask 内容一致（黑色底 + 白色源形状），只含 fill。
 */
export function createLayerMaskDataUrl(
  target: ShapeLayer | TextLayer,
  source: EditorLayer,
): string | undefined {
  if (source.type !== 'shape' && source.type !== 'text') return undefined
  const width = Math.max(1, Math.round(target.size.width))
  const height = Math.max(1, Math.round(target.size.height))
  const x = source.transform.x - target.transform.x
  const y = source.transform.y - target.transform.y
  const sourceWidth = source.size.width * Math.abs(source.transform.scaleX)
  const sourceHeight = source.size.height * Math.abs(source.transform.scaleY)
  const transform = `translate(${svgNumber(x)} ${svgNumber(y)}) rotate(${svgNumber(source.transform.rotation)}) scale(${source.transform.flipX ? -1 : 1} ${source.transform.flipY ? -1 : 1})`
  const content = source.type === 'text'
    ? `<text x="0" y="${svgNumber(sourceHeight * 0.8)}" font-family="${escapeSvg(source.fontFamily)}" font-size="${svgNumber(source.fontSize * Math.abs(source.transform.scaleY))}" fill="white">${escapeSvg(source.text)}</text>`
    : source.shape === 'ellipse'
      ? `<ellipse cx="${svgNumber(sourceWidth / 2)}" cy="${svgNumber(sourceHeight / 2)}" rx="${svgNumber(sourceWidth / 2)}" ry="${svgNumber(sourceHeight / 2)}" fill="white"/>`
      : `<rect width="${svgNumber(sourceWidth)}" height="${svgNumber(sourceHeight)}" rx="${svgNumber(source.radius ?? 0)}" fill="white"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="black"/><g transform="${transform}">${content}</g></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * shape/text 自身的矢量 mask：生成"目标内容 + mask 已合成"的 SVG data URL。
 *
 * 与 `createVectorMaskDataUrl` 的几何一致（源图层相对目标的 translate/rotate/flip 及
 * 左上原点旋转），输出的是**已蒙版的目标内容**，供桥直接显示、采样直接解码为位图。
 * `inverted` 时反转 mask 的黑白（与 `LayerMask.inverted` 语义一致；此前桥对 shape/text
 * 忽略 inverted，本卡一并修正，使画面与取样同源）。
 */
export function createVectorMaskedLayerDataUrl(
  target: Extract<EditorLayer, { type: 'shape' | 'text' }>,
  source: Extract<EditorLayer, { type: 'shape' | 'text' }>,
  inverted = false,
  resolveAssetUrl?: (assetId: string) => { url: string; width: number; height: number } | undefined,
): string | undefined {
  const width = Math.max(1, Math.round(target.size.width))
  const height = Math.max(1, Math.round(target.size.height))
  const x = source.transform.x - target.transform.x
  const y = source.transform.y - target.transform.y
  const sourceWidth = source.size.width * Math.abs(source.transform.scaleX)
  const sourceHeight = source.size.height * Math.abs(source.transform.scaleY)
  const sourceTransform = `translate(${svgNumber(x)} ${svgNumber(y)}) rotate(${svgNumber(source.transform.rotation)}) scale(${source.transform.flipX ? -1 : 1} ${source.transform.flipY ? -1 : 1})`
  const maskFill = inverted ? 'black' : 'white'
  const backgroundFill = inverted ? 'white' : 'black'
  const maskContent = source.type === 'text'
    ? `<text x="0" y="${svgNumber(sourceHeight * 0.8)}" font-family="${escapeSvg(source.fontFamily)}" font-size="${svgNumber(source.fontSize * Math.abs(source.transform.scaleY))}" fill="${maskFill}">${escapeSvg(source.text)}</text>`
    : source.shape === 'ellipse'
      ? `<ellipse cx="${svgNumber(sourceWidth / 2)}" cy="${svgNumber(sourceHeight / 2)}" rx="${svgNumber(sourceWidth / 2)}" ry="${svgNumber(sourceHeight / 2)}" fill="${maskFill}"/>`
      : `<rect width="${svgNumber(sourceWidth)}" height="${svgNumber(sourceHeight)}" rx="${svgNumber(source.radius ?? 0)}" fill="${maskFill}"/>`
  const targetContent = layerContentSvg(target, width, height, resolveAssetUrl)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><mask id="canvasforge-vector-mask"><rect width="100%" height="100%" fill="${backgroundFill}"/><g transform="${sourceTransform}">${maskContent}</g></mask></defs><g mask="url(#canvasforge-vector-mask)">${targetContent}</g></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
