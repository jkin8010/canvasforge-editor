import type { EditorDocument } from '../../core/index.js'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import type { ImageProcessor } from '../../processor/index.js'
import { apngFrameDataUrl, type ApngDecodedFrame } from '../../processor/apng-frame-types.js'
import type { RgbaImage } from '../selection/selection-wand.js'
import { cropRgbaImage } from '../crop/crop-rgba.js'
import { readTrim } from '../crop/trim-document.js'
import {
  applyExportBackground,
  encodePngWithCanvas,
  type ExportDocumentBackground,
} from './export-document.js'
import { muxAnimatedPng } from './apng-encode.js'

interface AnimatedEngine {
  renderDocumentRgba?(options?: { transparent?: boolean }): Promise<RgbaImage | undefined>
  bindLayerFrameCanvas?(layerId: string, canvas: HTMLCanvasElement | null): void
  refreshLayerFrame?(layerId: string): void
  getLayerFrameCanvas?(layerId: string): HTMLCanvasElement | undefined
  restoreLayerFrame?(layerId: string): void
  getLayerDocumentBounds?(layerId: string): { x: number; y: number; width: number; height: number } | undefined
}

export interface AnimatedPngInput {
  readonly document: EditorDocument
  readonly processor: Pick<ImageProcessor, 'apngFrames' | 'apngEncode' | 'apngInfo'>
  readonly engine?: AnimatedEngine
  readonly background?: ExportDocumentBackground
  /** WebP 有损质量（1–100）；PNG 忽略。 */
  readonly quality?: number
  /** WebP 需要完整画布帧；为 true 时跳过矩形裁剪渲染。 */
  readonly fullFrames?: boolean
}

export interface AnimatedPngResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly frameCount: number
}

interface LayerAnimation {
  readonly layerId: string
  readonly frames: readonly ApngDecodedFrame[]
  readonly canvas: HTMLCanvasElement
  readonly width: number
  readonly height: number
}

async function blobForAsset(document: EditorDocument, assetId: string): Promise<{ blob: Blob; width: number; height: number; mimeType: string } | undefined> {
  const asset = document.assets[assetId]
  if (!asset) return undefined
  const url = resolveDocumentAssetUrl(asset)
  if (!url) return undefined
  try {
    const response = await fetch(url)
    if (!response.ok) return undefined
    return { blob: await response.blob(), width: asset.width ?? 1, height: asset.height ?? 1, mimeType: asset.mimeType }
  } catch {
    return undefined
  }
}

async function frameBitmap(frame: ApngDecodedFrame): Promise<ImageBitmap> {
  const response = await fetch(apngFrameDataUrl(frame))
  return createImageBitmap(await response.blob())
}

async function pngBase64(image: RgbaImage): Promise<string> {
  const bytes = new Uint8Array(await (await encodePngWithCanvas(image)).arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export interface RenderedAnimationFrame {
  readonly image: RgbaImage
  readonly durationMs: number
}

export interface RenderedAnimation {
  readonly frames: readonly RenderedAnimationFrame[]
  readonly width: number
  readonly height: number
  /** 动画层并集的文档矩形；缺省表示整画布。 */
  readonly frameRect?: { x: number; y: number; width: number; height: number }
}

/**
 * 逐帧驱动文档里的 APNG 图层并原生渲染，供 APNG / 动画 WebP 共用。
 * 返回 undefined 表示没有 APNG 内容或运行时缺少逐帧渲染能力。
 */
export async function renderAnimatedFrames(input: AnimatedPngInput): Promise<RenderedAnimation | undefined> {
  const { document, processor, engine } = input
  if (!engine?.renderDocumentRgba || !engine.bindLayerFrameCanvas || !engine.refreshLayerFrame) return undefined
  if (!processor.apngFrames) return undefined

  const animations: LayerAnimation[] = []
  for (const layer of Object.values(document.layers)) {
    if (layer.type !== 'image' || layer.visible === false) continue
    const source = await blobForAsset(document, layer.assetId)
    if (!source) continue
    const sourceInput = { source: { ...source, assetId: layer.assetId } }
    // 先做轻量 APNG 探测，避免对每张普通 PNG 都解码全部帧。
    if (processor.apngInfo) {
      const info = await processor.apngInfo(sourceInput)
      if (!info.ok || !info.animated || info.numFrames <= 1) continue
    }
    const decoded = await processor.apngFrames(sourceInput)
    if (!decoded.ok || !decoded.animated || decoded.frames.length <= 1) continue
    /*
     * 帧 canvas 必须和 APNG 自身的画布尺寸一致，而不是图层显示尺寸。
     *
     * `bindLayerFrameCanvas` 会把 canvas 当成 paint 的“原图”；如果这里用图层
     * 的缩放后尺寸，Leafer 会再按图层宽度缩放一次，导出里 APNG 就等于被缩小两次。
     */
    const width = Math.max(1, Math.round(decoded.canvas.width || layer.size.width))
    const height = Math.max(1, Math.round(decoded.canvas.height || layer.size.height))
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    animations.push({ layerId: layer.id, frames: decoded.frames, canvas, width, height })
  }
  if (animations.length === 0) return undefined

  const frameCount = Math.max(...animations.map((item) => item.frames.length))
  const background = input.background ?? { kind: 'document' as const }
  const transparent = background.kind !== 'document'
  const documentWidth = Math.max(1, Math.round(document.canvas.width))
  const documentHeight = Math.max(1, Math.round(document.canvas.height))
  const trim = readTrim(document)
  const canvasWidth = trim ? Math.max(1, trim.width) : documentWidth
  const canvasHeight = trim ? Math.max(1, trim.height) : documentHeight
  let frameRect: { x: number; y: number; width: number; height: number } | undefined
  if (!trim && !input.fullFrames && background.kind !== 'custom-image' && engine.getLayerDocumentBounds) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    let complete = true
    for (const animation of animations) {
      const bounds = engine.getLayerDocumentBounds(animation.layerId)
      if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.width)) { complete = false; break }
      minX = Math.min(minX, bounds.x); minY = Math.min(minY, bounds.y)
      maxX = Math.max(maxX, bounds.x + bounds.width); maxY = Math.max(maxY, bounds.y + bounds.height)
    }
    if (complete && Number.isFinite(minX)) {
      minX = Math.max(0, Math.floor(minX) - 1); minY = Math.max(0, Math.floor(minY) - 1)
      maxX = Math.min(canvasWidth, Math.ceil(maxX) + 1); maxY = Math.min(canvasHeight, Math.ceil(maxY) + 1)
      const width = Math.max(1, maxX - minX); const height = Math.max(1, maxY - minY)
      if (width < canvasWidth * 0.92 || height < canvasHeight * 0.92) frameRect = { x: minX, y: minY, width, height }
    }
  }
  const frames: RenderedAnimationFrame[] = []
  const previousFrames = new Map<string, HTMLCanvasElement | null>()

  try {
    for (let index = 0; index < frameCount; index += 1) {
      let durationMs = 0
      for (const animation of animations) {
        if (!previousFrames.has(animation.layerId)) {
          previousFrames.set(animation.layerId, engine.getLayerFrameCanvas?.(animation.layerId) ?? null)
        }
        const frame = animation.frames[Math.min(index, animation.frames.length - 1)]!
        const bitmap = await frameBitmap(frame)
        const context = animation.canvas.getContext('2d')
        if (context) {
          context.clearRect(0, 0, animation.width, animation.height)
          context.drawImage(bitmap, 0, 0, animation.width, animation.height)
        }
        bitmap.close()
        engine.bindLayerFrameCanvas(animation.layerId, animation.canvas)
        engine.refreshLayerFrame(animation.layerId)
        durationMs = Math.max(durationMs, frame.durationMs)
      }

      const rect = frameRect && index > 0 ? frameRect : undefined
      const rendered = await engine.renderDocumentRgba({ transparent, ...(rect ? { rect } : {}) })
      if (!rendered) throw new Error('native-render-unavailable')
      const withBackground = applyExportBackground(rendered, background)
      const frameImage = trim ? cropRgbaImage(withBackground, trim) : withBackground
      frames.push({ image: frameImage, durationMs: Math.max(1, Math.round(durationMs)) })
    }
  } finally {
    for (const animation of animations) {
      const previous = previousFrames.get(animation.layerId)
      if (previous) engine.bindLayerFrameCanvas(animation.layerId, previous)
      else if (engine.restoreLayerFrame) engine.restoreLayerFrame(animation.layerId)
      else engine.bindLayerFrameCanvas(animation.layerId, null)
    }
  }

  return {
    frames,
    width: canvasWidth,
    height: canvasHeight,
    ...(frameRect ? { frameRect } : {}),
  }
}

/**
 * 文档级 APNG 导出：存在可见 APNG 图层时逐帧原生渲染，再交给 Rust APNG 编码器。
 * 返回 undefined 表示没有 APNG 内容，调用方应回退单帧 PNG。
 */
export async function exportAnimatedPng(input: AnimatedPngInput): Promise<AnimatedPngResult | undefined> {
  const { processor } = input
  if (!processor.apngEncode) return undefined
  const rendered = await renderAnimatedFrames(input)
  if (!rendered) return undefined
  const pngFrames = await Promise.all(rendered.frames.map(async (frame, index) => {
    const image = rendered.frameRect && index > 0 && frame.image.width !== rendered.frameRect.width
      ? cropRgbaImage(frame.image, rendered.frameRect)
      : frame.image
    return {
      png: new Uint8Array(await (await encodePngWithCanvas(image)).arrayBuffer()),
      x: rendered.frameRect && index > 0 ? rendered.frameRect.x : 0,
      y: rendered.frameRect && index > 0 ? rendered.frameRect.y : 0,
      width: image.width,
      height: image.height,
      durationMs: frame.durationMs,
    }
  }))
  const bytes = muxAnimatedPng(pngFrames, rendered.width, rendered.height, 0)
  return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' }), width: rendered.width, height: rendered.height, frameCount: pngFrames.length }
}

export interface AnimatedGifResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly frameCount: number
}

/** GIF 导出需要的处理器能力（比 APNG 多一个 exportGif）。 */
export interface AnimatedGifInput extends Omit<AnimatedPngInput, 'processor'> {
  readonly processor: Pick<ImageProcessor, 'apngFrames' | 'apngEncode' | 'apngInfo' | 'exportGif'>
}

/**
 * 把文档里的 APNG 动图导出为 GIF。
 *
 * 与 exportAnimatedPng 的三处关键差异：
 * 1. **不按 frameRect 裁剪**：GIF 要求所有帧尺寸一致，逐帧不同尺寸的优化在这里必须放弃；
 * 2. **有损**：GIF 最多 256 色、只有 1 位透明度，渐变与半透明边缘会有可见劣化；
 * 3. **延迟取整**：GIF 以 10ms 为单位，durationMs 会被就近取整。
 *
 * 因此能上 APNG 的场景应继续用 APNG，GIF 只用于「需要广泛分发」的场合。
 * 返回 undefined 表示没有动图内容或处理器缺少 GIF 能力。
 */
export async function exportAnimatedGif(input: AnimatedGifInput): Promise<AnimatedGifResult | undefined> {
  const { processor } = input
  if (!processor.exportGif) return undefined

  const rendered = await renderAnimatedFrames(input)
  if (!rendered) return undefined

  const frames = await Promise.all(
    rendered.frames.map(async (frame) => ({
      png: new Uint8Array(await (await encodePngWithCanvas(frame.image)).arrayBuffer()),
      delayMs: Math.max(10, Math.round(frame.durationMs)),
    })),
  )

  const result = await processor.exportGif({ frames })
  if (!result.ok) return undefined

  return {
    blob: new Blob([result.bytes.buffer as ArrayBuffer], { type: 'image/gif' }),
    width: rendered.width,
    height: rendered.height,
    frameCount: result.frameCount,
  }
}

