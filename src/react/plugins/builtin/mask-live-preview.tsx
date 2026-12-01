import { useEffect, useRef } from 'react'
import type { EditorEngine } from '../../../engine/index.js'
import type { ProcessorSource } from '../../../processor/index.js'
import { compositeMaskPreviewPixels, compositeMaskPreviewOntoDocument, maskPreviewRect, type MaskPreviewBackdrop } from './mask-live-preview-composite.js'

/**
 * MASK-LIVE-PREVIEW-01：Mask Editor 内的**只读**实时效果预览覆盖层。
 *
 * - 绝对定位覆盖 `.canvasforge-mask-editor-body`，`pointer-events:none`，z-index 低于 MagicBrushBar
 *   （画笔/Edge 预览仍可见在上层）；
 * - 按 Mask Editor 的 viewport（`data-canvasforge-viewport` = zoom,panX,panY）对齐绘制；
 * - 每 `pollMs` 用 `engine.export()` 取当前 Mask 灰度，和 source 合成（Alpha 相乘），
 *   透明区域露出 CSS 棋盘底；in-flight guard + 会话修订 stale 丢弃；
 * - 只读：不调用 applyPatches，不写文档/History。
 */
export interface MaskLivePreviewProps {
  readonly source: ProcessorSource | undefined
  readonly engine: EditorEngine | null
  readonly documentWidth: number
  readonly documentHeight: number
  readonly sessionRevision: number
  readonly inverted?: boolean
  readonly pollMs?: number
  /** 未确认的 Magic Brush/Edge 局部 matte（data URL）；有值时优先于当前 engine Mask。 */
  readonly previewMaskUrl?: string | null
  /**
   * MASK-PREVIEW-02：预览底色。缺省 `transparent`（CSS 棋盘垫底，行为与此前一致）。
   * `black`/`white`/`custom-color` 会把底色烙进预览像素，用于检查软边/半透明效果。
   */
  readonly backdrop?: MaskPreviewBackdrop
  /**
   * MASK-PREVIEW-02：文档底图（排除当前图层后的合成结果）。
   *
   * 有值时被抠掉的区域显示**下层图层**而不是棋盘；`undefined` 时行为与旧版一致。
   * 由调用方通过 `captureMaskPreviewBackdrop` 异步抓取，失败即不传（预览自动降级）。
   */
  readonly documentBackdrop?: HTMLImageElement | null
}

export function MaskLivePreview({
  source,
  engine,
  documentWidth,
  documentHeight,
  sessionRevision,
  inverted = false,
  pollMs = 200,
  previewMaskUrl = null,
  backdrop,
  documentBackdrop = null,
}: MaskLivePreviewProps): React.ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const revisionRef = useRef(sessionRevision)
  revisionRef.current = sessionRevision
  const backdropRef = useRef(backdrop)
  backdropRef.current = backdrop
  const documentBackdropRef = useRef(documentBackdrop)
  documentBackdropRef.current = documentBackdrop
  const sourceRef = useRef<HTMLImageElement | null>(null)
  const sourceUrlRef = useRef<string | null>(null)

  useEffect(() => {
    if (!source?.blob) return
    const url = URL.createObjectURL(source.blob)
    sourceUrlRef.current = url
    const image = new Image()
    image.src = url
    image.onload = () => { sourceRef.current = image }
    return () => {
      sourceRef.current = null
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current)
      sourceUrlRef.current = null
    }
  }, [source])

  useEffect(() => {
    if (!engine || !source) return
    let disposed = false
    let inFlight = false
    let cachedMask: { url: string; image: HTMLImageElement } | null = null
    const loadPreviewMask = (url: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      if (cachedMask?.url === url) { resolve(cachedMask.image); return }
      const image = new Image()
      image.onload = () => { cachedMask = { url, image }; resolve(image) }
      image.onerror = () => reject(new Error('Mask preview image failed to load'))
      image.src = url
    })

    const paint = (mask: CanvasImageSource, width: number, height: number): void => {
      const canvas = canvasRef.current
      const image = sourceRef.current
      if (!canvas || !image || disposed) return
      const body = canvas.closest('.canvasforge-mask-editor-body')
      const viewport = body?.closest('[data-canvasforge-region="mask-editor-modal"]')?.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
      if (!body || !viewport) return
      const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
      const rect = maskPreviewRect({
        zoom, panX: panX ?? 0, panY: panY ?? 0,
        documentWidth, documentHeight,
        viewportRect: viewport.getBoundingClientRect(),
        bodyRect: body.getBoundingClientRect(),
      })
      canvas.width = Math.max(1, Math.round(width))
      canvas.height = Math.max(1, Math.round(height))
      canvas.style.left = `${rect.x}px`
      canvas.style.top = `${rect.y}px`
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
      const context = canvas.getContext('2d')
      if (!context) return
      const sourceCanvas = document.createElement('canvas')
      sourceCanvas.width = canvas.width
      sourceCanvas.height = canvas.height
      const sourceContext = sourceCanvas.getContext('2d')
      const maskCanvas = document.createElement('canvas')
      maskCanvas.width = canvas.width
      maskCanvas.height = canvas.height
      const maskContext = maskCanvas.getContext('2d')
      if (!sourceContext || !maskContext) return
      sourceContext.drawImage(image, 0, 0, canvas.width, canvas.height)
      maskContext.drawImage(mask, 0, 0, canvas.width, canvas.height)
      const sourcePixels = sourceContext.getImageData(0, 0, canvas.width, canvas.height)
      const maskPixels = maskContext.getImageData(0, 0, canvas.width, canvas.height)
      // 有文档底图时按 source-over 叠到下层，否则沿用旧的单层行为。
      const backdropImage = documentBackdropRef.current
      if (backdropImage) {
        const documentCanvas = document.createElement('canvas')
        documentCanvas.width = canvas.width
        documentCanvas.height = canvas.height
        const documentContext = documentCanvas.getContext('2d')
        if (documentContext) {
          documentContext.drawImage(backdropImage, 0, 0, canvas.width, canvas.height)
          const documentPixels = documentContext.getImageData(0, 0, canvas.width, canvas.height)
          sourcePixels.data.set(compositeMaskPreviewOntoDocument(
            sourcePixels.data,
            maskPixels.data,
            documentPixels.data,
            inverted,
            backdropRef.current,
          ))
          context.putImageData(sourcePixels, 0, 0)
          return
        }
      }
      sourcePixels.data.set(compositeMaskPreviewPixels(sourcePixels.data, maskPixels.data, inverted, backdropRef.current))
      context.putImageData(sourcePixels, 0, 0)
    }

    const tick = async (): Promise<void> => {
      if (disposed || inFlight) return
      inFlight = true
      const revisionAtStart = revisionRef.current
      try {
        if (previewMaskUrl) {
          const previewMask = await loadPreviewMask(previewMaskUrl)
          if (disposed || revisionAtStart !== revisionRef.current) return
          paint(previewMask, documentWidth, documentHeight)
          canvasRef.current?.setAttribute('data-mask-live-preview-painted', 'matte')
          return
        }
        const blob = await engine.export({ format: 'image/png' })
        if (disposed || revisionAtStart !== revisionRef.current) return
        const bitmap = await createImageBitmap(blob)
        try {
          paint(bitmap, documentWidth, documentHeight)
        } finally {
          bitmap.close()
        }
      } catch {
        // 预览失败只影响视图：静默保留上一帧，绝不写文档。
      } finally {
        inFlight = false
      }
    }

    void tick()
    const timer = globalThis.setInterval(() => { void tick() }, pollMs)
    const body = canvasRef.current?.closest('.canvasforge-mask-editor-body')
    const observer = typeof ResizeObserver === 'undefined' || !body ? null : new ResizeObserver(() => { void tick() })
    if (observer && body) observer.observe(body)
    return () => {
      disposed = true
      globalThis.clearInterval(timer)
      observer?.disconnect()
    }
  }, [documentHeight, documentWidth, engine, inverted, pollMs, previewMaskUrl, sessionRevision, source])

  if (!source || !engine) return null
  return (
    <canvas
      ref={canvasRef}
      className="canvasforge-mask-live-preview-canvas"
      data-canvasforge-region="mask-live-preview"
      data-mask-live-preview-source={previewMaskUrl ? 'matte' : 'mask'}
      aria-hidden="true"
    />
  )
}
