/**
 * M11：渲染请求构造（客户端与 MCP 共用）。
 *
 * 为什么必须共用：只要两处各写一份，就会出现「MCP 少画了一层、客户端多画了一层」这类
 * 只有出图后才发现的分歧。请求构造是纯函数，放在 core 里，两边都只是调用方。
 *
 * 构造失败时**列出具体图层**，而不是静默跳过——静默跳过会让调用方拿到一张
 * 缺东西的图却以为成功，这种错误在流水线里极难发现。
 */

import type { EditorDocument } from '../document/index.js'
import type { ShapeLayer, TextLayer } from '../document/types.js'

/**
 * 多边形的画布坐标顶点（扁平 x,y 序列）。
 *
 * 与客户端 `regularPolygonPoints` 同一套约定（顶点朝上、起始角 -90°），
 * 六边形在画布与导出结果里必须长得一样。
 */
function polygonPoints(layer: ShapeLayer): number[] {
  const explicit = (layer as { points?: ReadonlyArray<{ x: number; y: number }> }).points
  if (explicit && explicit.length >= 3) {
    return explicit.flatMap((point) => [layer.transform.x + point.x, layer.transform.y + point.y])
  }
  // 没有显式顶点时按正六边形处理：与 Leafer 侧的默认边数一致。
  const sides = 6
  const radiusX = layer.size.width / 2
  const radiusY = layer.size.height / 2
  const points: number[] = []
  for (let index = 0; index < sides; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / sides
    points.push(
      layer.transform.x + radiusX + Math.cos(angle) * radiusX,
      layer.transform.y + radiusY + Math.sin(angle) * radiusY,
    )
  }
  return points
}

/** 渲染器认的图层描述（与 Rust 侧 serde 结构一一对应）。 */
export interface RenderLayerSpec {
  readonly type?: 'image' | 'shape' | 'text'
  readonly pngBase64?: string
  readonly x: number
  readonly y: number
  readonly width?: number
  readonly height?: number
  readonly opacity?: number
  readonly visible?: boolean
  readonly kind?: string
  readonly cornerRadius?: number
  readonly fill?: readonly [number, number, number, number]
  readonly stroke?: readonly [number, number, number, number]
  readonly strokeWidth?: number
  readonly text?: string
  readonly fontSize?: number
  /** 字重。只影响字体文件的选择，不影响光栅化算法。 */
  readonly fontWeight?: number
  readonly lineHeight?: number
  /** 多边形顶点（扁平画布坐标）；仅 polygon 使用。 */
  readonly points?: readonly number[]
  readonly align?: string
  readonly fontBase64?: string
}

export interface RenderRequestSpec {
  readonly width: number
  readonly height: number
  readonly background?: readonly [number, number, number, number]
  readonly layers: readonly RenderLayerSpec[]
}

export interface BuildRenderRequestResult {
  readonly request?: RenderRequestSpec
  /** 无法渲染的图层说明；非空时 request 也为空。 */
  readonly unsupported: readonly string[]
}

/** 解析 CSS 颜色为 RGBA；无法解析时返回透明。 */
export function parseRenderColor(value: unknown): [number, number, number, number] {
  if (typeof value !== 'string') return [0, 0, 0, 0]
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim())
  if (!hex) return [0, 0, 0, 0]
  const rgb = hex[1] as string
  const alpha = hex[2] ? parseInt(hex[2], 16) : 255
  return [
    parseInt(rgb.slice(0, 2), 16),
    parseInt(rgb.slice(2, 4), 16),
    parseInt(rgb.slice(4, 6), 16),
    alpha,
  ]
}

/** 纯色 Paint 转 RGBA；渐变/图案返回 undefined（渲染器不支持）。 */
function paintToRgba(paint: unknown): [number, number, number, number] | undefined {
  if (!paint || typeof paint !== 'object') return undefined
  const value = paint as { kind?: string; color?: string; opacity?: number }
  if (value.kind !== 'solid' || typeof value.color !== 'string') return undefined
  const rgba = parseRenderColor(value.color)
  const opacity = typeof value.opacity === 'number' ? value.opacity : 1
  return [rgba[0], rgba[1], rgba[2], Math.round(rgba[3] * opacity)]
}

export interface BuildRenderRequestOptions {
  /** 字体字节（base64）；文本图层需要，渲染器不内嵌字体。 */
  readonly fontBase64?: string
}

/**
 * 从文档构造渲染请求。
 *
 * 只要有一个图层无法渲染就整体失败并列出原因——不做"尽力渲染一部分"。
 */
export function buildRenderRequest(
  document: EditorDocument,
  options: BuildRenderRequestOptions = {},
): BuildRenderRequestResult {
  const layers: RenderLayerSpec[] = []
  const unsupported: string[] = []

  for (const layerId of document.rootLayerIds) {
    const layer = document.layers[layerId]
    if (!layer) continue

    if (layer.type === 'shape') {
      const shapeLayer = layer as ShapeLayer & { fill?: unknown }
      const fill = paintToRgba(shapeLayer.fill)
      if (!fill) {
        unsupported.push('non-solid-shape-fill:' + layer.name)
        continue
      }
      layers.push({
        type: 'shape',
        kind: (shapeLayer as { shape?: string }).shape ?? 'rectangle',
        x: layer.transform.x,
        y: layer.transform.y,
        width: layer.size.width,
        height: layer.size.height,
        // 多边形顶点交给渲染器会变成「各画一套」：正多边形的边数与朝向是视觉决定，
        // 所以这里把它算好、以画布坐标传过去。三角形的顶点由渲染器按包围盒推导，不传。
        ...(shapeLayer.shape === 'polygon' ? { points: polygonPoints(shapeLayer) } : {}),
        ...(shapeLayer.shape === 'line' ? { strokeWidth: Math.max(1, shapeLayer.strokeWidth ?? 1) } : {}),
        fill,
        opacity: layer.opacity,
        visible: layer.visible,
      })
      continue
    }

    if (layer.type === 'text') {
      if (!options.fontBase64) {
        unsupported.push('text-without-font:' + layer.name)
        continue
      }
      const textLayer = layer as TextLayer & { fill?: unknown }
      layers.push({
        type: 'text',
        text: textLayer.text ?? '',
        fontBase64: options.fontBase64,
        fontSize: textLayer.fontSize ?? 16,
        fontWeight: typeof textLayer.fontWeight === 'number' ? textLayer.fontWeight : 400,
        align: textLayer.align ?? 'left',
        fill: paintToRgba(textLayer.fill) ?? [0, 0, 0, 255],
        x: layer.transform.x,
        y: layer.transform.y,
        width: layer.size.width,
        height: layer.size.height,
        opacity: layer.opacity,
        visible: layer.visible,
      })
      continue
    }

    if (layer.type !== 'image') {
      unsupported.push(layer.type + ':' + layer.name)
      continue
    }
    const asset = document.assets[layer.assetId]
    if (!asset) {
      unsupported.push('missing-asset:' + layer.assetId)
      continue
    }
    if (asset.source.kind !== 'data') {
      unsupported.push('non-inline-asset:' + asset.id)
      continue
    }
    layers.push({
      type: 'image',
      pngBase64: asset.source.data.replace(/^data:[^;]+;base64,/, ''),
      x: layer.transform.x,
      y: layer.transform.y,
      width: layer.size.width,
      height: layer.size.height,
      opacity: layer.opacity,
      visible: layer.visible,
    })
  }

  if (unsupported.length > 0) return { unsupported }
  return {
    request: {
      width: document.canvas.width,
      height: document.canvas.height,
      // `canvas.background` 是 Paint 对象（solid/gradient/…），不是 CSS 字符串：
      // 直接交给 parseRenderColor 会永远得到透明，导出的 PNG 背景就丢了。
      background: paintToRgba(document.canvas.background) ?? [0, 0, 0, 0],
      layers,
    },
    unsupported: [],
  }
}

export interface BuildRenderRequestAsyncOptions extends BuildRenderRequestOptions {
  /**
   * 非内联资产（IndexedDB local 源、外部 URL）的字节提供者，返回 base64。
   *
   * 为什么需要它：导入到画布的图片在文档里存的是 local 源，而渲染器只认字节。
   * 没有这个回调，所有导入图片都会被判为不可渲染——表现是导出预览永远弹不出来。
   */
  readonly resolveAssetBase64?: (assetId: string) => Promise<string | undefined>
}

/**
 * 异步版本：额外解析非内联资产。
 *
 * 与同步版共用同一套字段映射，只有资产读取这一步是异步的。
 * 保留同步版是因为它可被单测直接断言（纯函数），不必为了一个 async 让所有调用点等待。
 */
export async function buildRenderRequestAsync(
  document: EditorDocument,
  options: BuildRenderRequestAsyncOptions = {},
): Promise<BuildRenderRequestResult> {
  const layers: RenderLayerSpec[] = []
  const unsupported: string[] = []

  for (const layerId of document.rootLayerIds) {
    const layer = document.layers[layerId]
    if (!layer) continue

    if (layer.type === 'shape') {
      const shapeLayer = layer as ShapeLayer & { fill?: unknown }
      const fill = paintToRgba(shapeLayer.fill)
      if (!fill) { unsupported.push('non-solid-shape-fill:' + layer.name); continue }
      layers.push({
        type: 'shape',
        kind: (shapeLayer as { shape?: string }).shape ?? 'rectangle',
        x: layer.transform.x, y: layer.transform.y,
        width: layer.size.width, height: layer.size.height,
        // 与同步版 buildRenderRequest 保持一致：多边形顶点与线段宽度必须一起传，
        // 否则同一份文档在两个 builder 下渲染结果不同（多边形丢顶点、线段丢线宽）。
        ...(shapeLayer.shape === 'polygon' ? { points: polygonPoints(shapeLayer) } : {}),
        ...(shapeLayer.shape === 'line' ? { strokeWidth: Math.max(1, shapeLayer.strokeWidth ?? 1) } : {}),
        fill, opacity: layer.opacity, visible: layer.visible,
      })
      continue
    }

    if (layer.type === 'text') {
      if (!options.fontBase64) { unsupported.push('text-without-font:' + layer.name); continue }
      const textLayer = layer as TextLayer & { fill?: unknown }
      layers.push({
        type: 'text',
        text: textLayer.text ?? '',
        fontBase64: options.fontBase64,
        fontSize: textLayer.fontSize ?? 16,
        fontWeight: typeof textLayer.fontWeight === 'number' ? textLayer.fontWeight : 400,
        align: textLayer.align ?? 'left',
        fill: paintToRgba(textLayer.fill) ?? [0, 0, 0, 255],
        x: layer.transform.x, y: layer.transform.y,
        width: layer.size.width, height: layer.size.height,
        opacity: layer.opacity, visible: layer.visible,
      })
      continue
    }

    if (layer.type !== 'image') { unsupported.push(layer.type + ':' + layer.name); continue }

    const asset = document.assets[layer.assetId]
    if (!asset) { unsupported.push('missing-asset:' + layer.assetId); continue }

    let base64: string | undefined
    if (asset.source.kind === 'data') {
      base64 = asset.source.data.replace(/^data:[^;]+;base64,/, '')
    } else {
      base64 = await options.resolveAssetBase64?.(layer.assetId)
    }
    if (!base64) { unsupported.push('asset-not-readable:' + layer.assetId); continue }

    layers.push({
      type: 'image',
      pngBase64: base64,
      x: layer.transform.x, y: layer.transform.y,
      width: layer.size.width, height: layer.size.height,
      opacity: layer.opacity, visible: layer.visible,
    })
  }

  if (unsupported.length > 0) return { unsupported }
  return {
    request: {
      width: document.canvas.width,
      height: document.canvas.height,
      // `canvas.background` 是 Paint 对象（solid/gradient/…），不是 CSS 字符串：
      // 直接交给 parseRenderColor 会永远得到透明，导出的 PNG 背景就丢了。
      background: paintToRgba(document.canvas.background) ?? [0, 0, 0, 0],
      layers,
    },
    unsupported: [],
  }
}
