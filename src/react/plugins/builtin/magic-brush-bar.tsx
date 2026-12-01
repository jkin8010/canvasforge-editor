import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { GuidedMattingPrompt } from '../../../processor/types.js'
import {
  consumeMagicBrushAction,
  getMagicBrushConfig,
  setMagicBrushRuntime,
  subscribeMagicBrush,
  updateMagicBrush,
} from './magic-brush-state.js'
import { useBrushHost } from './magic-brush-host.js'

import type { ProcessorSource, ImageProcessor } from '../../../processor/index.js'
import { useI18n } from '../../../i18n/index.js'
import {
  edgeRefineUnknownBand,
  isMagicBrushRequestCurrent,
  magicBrushPrompts,
  magicBrushRoi,
  type MagicBrushKind,
  type MagicBrushRequestIdentity,
  type MagicBrushStroke,
} from './magic-brush.js'
import { drawEdgePreview, type EdgePreviewMode } from './edge-preview.js'

/** CUT-06-MB-MVP：Mask Editor 内的前景/背景提示式魔法笔刷。 */

export interface MagicBrushBarProps {
  readonly processor: ImageProcessor | undefined
  readonly documentId: string
  readonly layerId: string
  readonly sessionRevision: number
  readonly disabled?: boolean
  readonly getSource: () => Promise<ProcessorSource | undefined>
  readonly getMaskSource: () => Promise<ProcessorSource | undefined>
  readonly applyMaskResult: (
    dataUrl: string,
    width: number,
    height: number,
    shouldApply: () => boolean,
  ) => Promise<boolean>
  readonly decontaminateCapable?: boolean
  readonly onDecontaminateChange?: (settings: EdgeDecontaminateSettings) => void
  /** 未确认的局部 matte 预览（data URL，已合成回整张 Mask）；null 表示没有预览。 */
  readonly onPreviewMaskChange?: (maskUrl: string | null) => void
  /** 实时预览开启时把粗提示笔画降为细轮廓，避免遮住结果。 */
  readonly outlinePrompts?: boolean
  /** 实时预览 ON 时隐藏 ROI/edge band/历史提示线，只显示当前一笔。 */
  readonly hideOverlays?: boolean
  readonly initialMode?: 'magic' | 'edge'
  readonly initialActive?: boolean
  readonly forceEdgeMode?: boolean
  /** 参数栏接管控件时置 true：画布层只保留涂抹，不再渲染控制条。 */
  readonly hideControls?: boolean
  /** false 时笔刷 canvas 不接收指针（选择形状/文字等非笔刷工具）。 */
  readonly interactive?: boolean
  /** 写入即完成（主画布）：写完清除预览与笔迹，不留在画面上。 */
  readonly clearAfterApply?: boolean
  /**
   * 文档坐标 → 目标蒙版像素坐标。
   *
   * 涂抹层拿到的是**文档坐标**，而种子要写进**图层资产像素空间**。
   * 遮罩编辑器里画布就是蒙版，两者重合；主画布上图层有位移和缩放，
   * 不换算就会整体偏移到图层角落——即"笔刷原点是画布左上角"的现象。
   */
  readonly mapStrokePoint?: (point: { x: number; y: number }) => { x: number; y: number }
  readonly onClose?: () => void
}

export interface EdgeDecontaminateSettings {
  readonly enabled: boolean
  readonly backgroundColor: string
  readonly strength: number
}

interface PreviewState {
  readonly url: string
  readonly width: number
  readonly height: number
  readonly roi: { x: number; y: number; width: number; height: number }
  readonly request: MagicBrushRequestIdentity
  readonly image: HTMLImageElement
  /** 最终蒙版（含笔迹）的 alpha 图：魔法笔刷预览用它，所见即所写。 */
  readonly maskImage?: HTMLImageElement
  readonly maskUrl: string
}

function docPoint(host: HTMLElement, clientX: number, clientY: number): { x: number; y: number } | undefined {
  const modal = host.closest('[data-canvasforge-region="mask-editor-modal"]')
  const viewport = modal?.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]') ?? host.closest<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
  if (!viewport) return undefined
  const rect = viewport.getBoundingClientRect()
  if (clientX < rect.left || clientY < rect.top || clientX > rect.right || clientY > rect.bottom) return undefined
  const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
  return { x: (clientX - rect.left - panX) / zoom, y: (clientY - rect.top - panY) / zoom }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/**
 * Mask Editor 导出的画布是 luminance 图像（引擎 canvas 背景不透明）；Guided Matting
 * 的 Rust 输入按 alpha 解释 mask。这里只做输入通道换算：alpha = 亮度，RGB 白色。
 */
async function maskSourceToAlpha(mask: ProcessorSource): Promise<ProcessorSource> {
  try {
    const url = URL.createObjectURL(mask.blob)
    const image = await loadImage(url)
    URL.revokeObjectURL(url)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return mask
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < pixels.data.length; index += 4) {
      const luminance = Math.round(pixels.data[index]! * 0.2126 + pixels.data[index + 1]! * 0.7152 + pixels.data[index + 2]! * 0.0722)
      pixels.data[index] = 255
      pixels.data[index + 1] = 255
      pixels.data[index + 2] = 255
      pixels.data[index + 3] = luminance
    }
    context.putImageData(pixels, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Mask conversion failed')), 'image/png')
    })
    return { ...mask, blob, mimeType: 'image/png' }
  } catch {
    return mask
  }
}


/** 把绿/红提示笔画作为硬约束烧进 alpha Mask：绿=保留（255），红=删除（0）。 */
async function applyPromptSeeds(mask: ProcessorSource, strokes: readonly MagicBrushStroke[]): Promise<ProcessorSource> {
  if (strokes.length === 0) return mask
  try {
    const url = URL.createObjectURL(mask.blob)
    const image = await loadImage(url)
    URL.revokeObjectURL(url)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d')
    if (!context) return mask
    context.drawImage(image, 0, 0)
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue
      context.globalCompositeOperation = stroke.kind === 'foreground' ? 'source-over' : 'destination-out'
      context.strokeStyle = '#ffffff'
      context.fillStyle = '#ffffff'
      context.lineWidth = Math.max(1, stroke.radius * 2)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.beginPath()
      const first = stroke.points[0]!
      context.moveTo(first.x, first.y)
      for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
      context.stroke()
      {
        for (const point of stroke.points) {
          context.beginPath()
          context.arc(point.x, point.y, Math.max(1, stroke.radius), 0, Math.PI * 2)
          context.fill()
        }
      }
    }
    context.globalCompositeOperation = 'source-over'
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Prompt seed composition failed')), 'image/png')
    })
    return { ...mask, blob, mimeType: 'image/png' }
  } catch {
    return mask
  }
}
/** 把绿/红提示笔画直接画进灰度 Mask（白=保留，黑=删除），供实时预览/确认使用。 */
async function applyPromptSeedsToMaskUrl(mask: ProcessorSource, strokes: readonly MagicBrushStroke[], softness = 0): Promise<string> {
  const url = URL.createObjectURL(mask.blob)
  try {
    const image = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Prompt mask seed failed')
    context.drawImage(image, 0, 0)
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue
      context.strokeStyle = stroke.kind === 'foreground' ? '#ffffff' : '#000000'
      context.fillStyle = context.strokeStyle
      context.lineWidth = Math.max(1, stroke.radius * 2)
      /*
       * 软硬也要作用到写进蒙版的笔迹上。
       *
       * 只让预览变软没有意义——用户看到的软边和最终蒙版的硬边对不上，
       * 等于参数只装饰了预览。模糊半径与预览使用同一换算。
       */
      const feather = Math.max(0, Math.min(1, softness / 100)) * (stroke.radius / 2)
      context.filter = feather > 0.5 ? `blur(${feather.toFixed(2)}px)` : 'none'
      context.lineCap = 'round'
      context.lineJoin = 'round'
      context.beginPath()
      const first = stroke.points[0]!
      context.moveTo(first.x, first.y)
      for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
      context.stroke()
      for (const point of stroke.points) {
        context.beginPath()
        context.arc(point.x, point.y, Math.max(1, stroke.radius), 0, Math.PI * 2)
        context.fill()
      }
    }
    context.filter = 'none'
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 把结果 ROI 合成回原始 Mask，ROI 外保持原始像素（处理器 trimap 外是二值化的）。 */
/**
 * 生成"蒙版边缘 ± radius"的带状区域（白 = 带内）。
 *
 * 做法是模糊后取中间值：模糊把硬边摊成渐变，取 0.1~0.9 之间就是一条围绕边缘的带。
 * 比腐蚀/膨胀便宜得多，也对软边蒙版更稳。
 */
async function buildEdgeBandMaskUrl(baseMask: ProcessorSource, radius: number): Promise<string> {
  const baseUrl = URL.createObjectURL(baseMask.blob)
  try {
    const image = await loadImage(baseUrl)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Edge band mask failed')
    context.filter = `blur(${Math.max(1, radius)}px)`
    context.drawImage(image, 0, 0)
    context.filter = 'none'
    const data = context.getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < data.data.length; index += 4) {
      const value = data.data[index] ?? 0
      // 只保留边缘过渡区，其余透掉。
      const inside = value > 10 && value < 245
      data.data[index] = 255
      data.data[index + 1] = 255
      data.data[index + 2] = 255
      data.data[index + 3] = inside ? 255 : 0
    }
    context.putImageData(data, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(baseUrl)
  }
}

async function composeMaskResult(baseMask: ProcessorSource, resultLuminanceUrl: string, roi: { x: number; y: number; width: number; height: number }, bandRadius?: number): Promise<string> {
  const baseUrl = URL.createObjectURL(baseMask.blob)
  const rawImage = await loadImage(baseUrl)
  URL.revokeObjectURL(baseUrl)
  const resultImage = await loadImage(resultLuminanceUrl)
  const canvas = document.createElement('canvas')
  canvas.width = rawImage.naturalWidth || rawImage.width
  canvas.height = rawImage.naturalHeight || rawImage.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Magic brush mask composition failed')
  context.drawImage(rawImage, 0, 0)
  context.save()
  context.beginPath()
  context.rect(roi.x, roi.y, roi.width, roi.height)
  context.clip()
  if (bandRadius && bandRadius > 0) {
    /*
     * 只把结果写进"蒙版边缘带"。
     *
     * 求解器无论收到多大的未知带，返回的都是一整块 ROI 的结果；直接铺上去，
     * 用户在远离边缘处涂一笔也会长出内容——边缘精修就退化成魔法笔刷了。
     */
    const bandUrl = await buildEdgeBandMaskUrl(baseMask, bandRadius)
    const bandImage = await loadImage(bandUrl)
    const resultCanvas = document.createElement('canvas')
    resultCanvas.width = canvas.width
    resultCanvas.height = canvas.height
    const resultContext = resultCanvas.getContext('2d')
    if (!resultContext) throw new Error('Magic brush mask composition failed')
    resultContext.drawImage(resultImage, 0, 0)
    resultContext.globalCompositeOperation = 'destination-in'
    resultContext.drawImage(bandImage, 0, 0)
    context.drawImage(resultCanvas, 0, 0)
  } else {
    context.drawImage(resultImage, 0, 0)
  }
  context.restore()
  return canvas.toDataURL('image/png')
}

/** 结果 alpha（trimap）转成 Mask Editor 的 luminance 资产：RGB=alpha，alpha=不透明。 */
async function toLuminanceMask(url: string): Promise<string> {
  const image = await loadImage(url)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth || image.width
  canvas.height = image.naturalHeight || image.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Magic brush mask conversion failed')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let index = 0; index < pixels.data.length; index += 4) {
    const alpha = pixels.data[index + 3]!
    pixels.data[index] = alpha
    pixels.data[index + 1] = alpha
    pixels.data[index + 2] = alpha
    pixels.data[index + 3] = 255
  }
  context.putImageData(pixels, 0, 0)
  return canvas.toDataURL('image/png')
}

/** 预览用 alpha matte：灰度/透明结果 → RGB 白 + Alpha=覆盖度，避免把 ROI 整块画成不透明方块。 */
async function toAlphaMatte(url: string): Promise<string> {
  const image = await loadImage(url)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth || image.width
  canvas.height = image.naturalHeight || image.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Magic brush preview conversion failed')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  for (let index = 0; index < pixels.data.length; index += 4) {
    const alpha = pixels.data[index + 3] ?? 0
    const luma = Math.round(((pixels.data[index] ?? 0) * 299 + (pixels.data[index + 1] ?? 0) * 587 + (pixels.data[index + 2] ?? 0) * 114) / 1000)
    const coverage = alpha < 250 ? alpha : luma
    pixels.data[index] = 255
    pixels.data[index + 1] = 255
    pixels.data[index + 2] = 255
    pixels.data[index + 3] = coverage
  }
  context.putImageData(pixels, 0, 0)
  return canvas.toDataURL('image/png')
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Magic brush preview failed to load'))
    image.src = url
  })
}

/**
 * 单类笔迹时，从当前蒙版补一个反类样本。
 *
 * 求解器要求前景与背景都有样本，否则直接失败——用户只涂「保留」时看到的是
 * "毫无反应"，只有再补一笔删除才有结果。这不该是用户的负担：蒙版本身就告诉了
 * 我们哪边是前景、哪边是背景，从笔迹附近取反类像素作为样本即可。
 */
async function synthesizeMissingPrompt(
  mask: ProcessorSource,
  prompts: GuidedMattingPrompt[],
  roi: { x: number; y: number; width: number; height: number },
): Promise<GuidedMattingPrompt | null> {
  const hasForeground = prompts.some((prompt) => prompt.kind === 'foreground')
  const hasBackground = prompts.some((prompt) => prompt.kind === 'background')
  if (hasForeground && hasBackground) return null
  const wantForeground = !hasForeground

  const url = URL.createObjectURL(mask.blob)
  try {
    const image = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    context.drawImage(image, 0, 0)
    const imageData = context.getImageData(roi.x, roi.y, Math.max(1, roi.width), Math.max(1, roi.height))
    const pixels = imageData.data as Uint8ClampedArray

    // 在 ROI 内按网格取样，取离中心最近的、与目标类别匹配的像素。
    const step = Math.max(4, Math.round(Math.min(roi.width, roi.height) / 24))
    const centreX = roi.width / 2
    const centreY = roi.height / 2
    let best: { x: number; y: number; distance: number } | null = null
    for (let y = 0; y < roi.height; y += step) {
      for (let x = 0; x < roi.width; x += step) {
        const alpha = pixels[(y * roi.width + x) * 4 + 3] ?? 0
        const isForegroundPixel = alpha > 128
        if (isForegroundPixel !== wantForeground) continue
        const distance = Math.hypot(x - centreX, y - centreY)
        if (!best || distance < best.distance) best = { x: x + roi.x, y: y + roi.y, distance }
      }
    }
    if (!best) return null
    return {
      kind: wantForeground ? 'foreground' : 'background',
      geometry: { kind: 'stroke' as const, points: [{ x: best.x, y: best.y }, { x: best.x + 1, y: best.y + 1 }] },
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function MagicBrushBar(props: MagicBrushBarProps): React.ReactNode {
  const { t } = useI18n()
  const host = useBrushHost()
  const config = useSyncExternalStore(
    (onChange) => subscribeMagicBrush(host, onChange),
    () => getMagicBrushConfig(host),
    () => getMagicBrushConfig(host),
  )
  // 单一用途宿主（选区精修浮层）仍可强制开启，不必先选工具。
  const active = config.enabled || (props.initialActive ?? false)
  const setActive = (next: boolean): void => updateMagicBrush(host, { enabled: next })
  const tool = config.tool
  const setTool = (next: 'magic' | 'edge'): void => updateMagicBrush(host, { tool: next })
  const edgeMode = tool === 'edge'
  const kind = config.kind
  const setKind = (next: MagicBrushKind): void => updateMagicBrush(host, { kind: next })
  const kindRef = useRef<MagicBrushKind>('foreground')
  const radius = config.radius
  const setRadius = (next: number): void => updateMagicBrush(host, { radius: next })
  const edgeBand = config.edgeBand
  const setEdgeBand = (next: number): void => updateMagicBrush(host, { edgeBand: next })
  const softness = config.softness
  const setSoftness = (next: number): void => updateMagicBrush(host, { softness: next })
  const previewMode = config.previewMode
  const setPreviewMode = (next: EdgePreviewMode): void => updateMagicBrush(host, { previewMode: next })
  const decontaminateEnabled = config.decontaminateEnabled
  const setDecontaminateEnabled = (next: boolean): void => updateMagicBrush(host, { decontaminateEnabled: next })
  const decontaminateColor = config.decontaminateColor
  const setDecontaminateColor = (next: string): void => updateMagicBrush(host, { decontaminateColor: next })
  const decontaminateStrength = config.decontaminateStrength
  const setDecontaminateStrength = (next: number): void => updateMagicBrush(host, { decontaminateStrength: next })
  useEffect(() => {
    props.onDecontaminateChange?.({ enabled: decontaminateEnabled, backgroundColor: decontaminateColor, strength: decontaminateStrength })
  }, [decontaminateEnabled, decontaminateColor, decontaminateStrength, props.onDecontaminateChange])
  const [strokes, setStrokes] = useState<readonly MagicBrushStroke[]>([])
  const strokesRef = useRef<readonly MagicBrushStroke[]>([])
  const [preview, setPreview] = useState<PreviewState | null>(null)
  const [solving, setSolving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef<{ kind: MagicBrushKind; radius: number; points: { x: number; y: number }[] } | null>(null)
  const activeRef = useRef(false)
  const tokenRef = useRef(0)
  const previewRef = useRef<PreviewState | null>(null)
  const currentRef = useRef({ documentId: props.documentId, layerId: props.layerId, sessionRevision: props.sessionRevision })

  const capability = Boolean(props.processor?.capabilities.has('guided-matting'))
  const unavailable = props.disabled || !capability
  currentRef.current = { documentId: props.documentId, layerId: props.layerId, sessionRevision: props.sessionRevision }
  kindRef.current = kind
  strokesRef.current = strokes
  activeRef.current = active
  previewRef.current = preview

  useEffect(() => () => { tokenRef.current += 1 }, [])

  const redraw = (): void => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1)
    const width = Math.max(1, Math.round(host.clientWidth * dpr))
    const height = Math.max(1, Math.round(host.clientHeight * dpr))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    const modal = host.closest('[data-canvasforge-region="mask-editor-modal"]')
    const viewport = modal?.querySelector<HTMLElement>('[data-canvasforge-region="canvas-viewport"]') ?? host.closest<HTMLElement>('[data-canvasforge-region="canvas-viewport"]')
    if (!viewport) return
    const rect = viewport.getBoundingClientRect()
    const hostRect = host.getBoundingClientRect()
    const [zoom, panX, panY] = (viewport.getAttribute('data-canvasforge-viewport') ?? '1,0,0').split(',').map(Number) as [number, number, number]
    const baseX = rect.left - hostRect.left + panX
    const baseY = rect.top - hostRect.top + panY
    context.save()
    context.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * baseX, dpr * baseY)
    const currentPreview = previewRef.current
    if (currentPreview && !props.hideOverlays) {
      if (edgeMode) {
        drawEdgePreview(context, currentPreview.image, currentPreview.roi, previewMode, zoom)
      } else {
        context.save()
        context.beginPath()
        context.rect(currentPreview.roi.x, currentPreview.roi.y, currentPreview.roi.width, currentPreview.roi.height)
        context.clip()
        context.drawImage(currentPreview.maskImage ?? currentPreview.image, 0, 0)
        context.restore()
      }
      context.strokeStyle = 'rgba(255,255,255,.75)'
      context.lineWidth = 1 / zoom
      context.strokeRect(currentPreview.roi.x, currentPreview.roi.y, currentPreview.roi.width, currentPreview.roi.height)
    }
    const drawStroke = (stroke: { kind: MagicBrushKind; radius: number; points: readonly { x: number; y: number }[] }, outline = false): void => {
      if (stroke.points.length === 0) return
      const alpha = outline ? 0.85 : edgeMode ? 0.3 + (softness / 100) * 0.4 : 0.55
      context.strokeStyle = stroke.kind === 'foreground' ? `rgba(64, 220, 120, ${alpha})` : `rgba(255, 84, 84, ${alpha})`
      context.fillStyle = context.strokeStyle
      context.lineWidth = outline ? Math.max(1, 2 / zoom) : Math.max(1, stroke.radius * 2)
      context.lineCap = 'round'
      context.lineJoin = 'round'
      /*
       * 软硬要看得见。
       *
       * 之前笔迹是一条实心线，无论软硬调到多少都长一样——控件在动、画面不变，
       * 用户只能怀疑参数坏了。这里按软硬给描边加模糊：0 = 硬边，100 = 明显羽化。
       * 模糊半径同时按缩放补偿，保证视觉粗细与笔刷半径一致。
       */
      const feather = outline ? 0 : Math.max(0, Math.min(1, softness / 100)) * (stroke.radius / 2)
      context.filter = feather > 0.5 ? `blur(${(feather / Math.max(0.2, zoom)).toFixed(2)}px)` : 'none'
      context.beginPath()
      context.moveTo(stroke.points[0]!.x, stroke.points[0]!.y)
      for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
      context.stroke()
      context.filter = 'none'
      if (!outline) {
        const last = stroke.points[stroke.points.length - 1]!
        context.beginPath()
        context.arc(last.x, last.y, stroke.radius, 0, Math.PI * 2)
        context.fill()
      }
    }
    for (const stroke of strokes) {
      if (!props.hideOverlays) drawStroke(stroke, props.outlinePrompts === true)
    }
    if (drawingRef.current) drawStroke(drawingRef.current, props.outlinePrompts === true)
    context.restore()
  }

  useEffect(() => { redraw() }, [strokes, preview, active, edgeMode, previewMode, softness, props.hideOverlays, props.outlinePrompts])
  useEffect(() => { props.onPreviewMaskChange?.(preview?.maskUrl ?? null) }, [preview, props.onPreviewMaskChange])
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => redraw())
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const current = (request: MagicBrushRequestIdentity): boolean => (
    tokenRef.current === request.token && isMagicBrushRequestCurrent(request, currentRef.current)
  )

  const solve = async (documentStrokes: readonly MagicBrushStroke[]): Promise<void> => {
    /*
     * 写蒙版前统一换算到蒙版像素空间。
     *
     * 笔迹本身按文档坐标记录（浮层就在文档空间），而种子要写进图层资产像素空间；
     * 主画布上图层有位移，不换算就会整体偏移到图层左上角。
     */
    const nextStrokes: readonly MagicBrushStroke[] = props.mapStrokePoint
      ? documentStrokes.map((stroke) => ({
          ...stroke,
          points: stroke.points.map((point) => props.mapStrokePoint!(point)),
        }))
      : documentStrokes
    /*
     * 魔法笔刷不走 matting。
     *
     * 它的语义是"在任意位置扩展或删除蒙版"——把笔迹写进蒙版即可，
     * 不需要求解器。之前两个工具共用 matting，导致魔法笔刷被"必须同时
     * 提供前景与背景样本"的规则卡住：只涂保留毫无反应，还要再涂一笔删除
     * 才有结果，而且每次都要等近两秒的 Rust 求解。
     */
    if (!edgeMode) {
      const raw = await props.getMaskSource()
      if (!raw) return
      const seededUrl = await applyPromptSeedsToMaskUrl(raw, nextStrokes, softness)
      /* 直接写入：魔法笔刷改的就是蒙版本身，没有需要"确认"的中间态。 */
      const maskImage = await loadImage(await toAlphaMatte(seededUrl))
      setPreview({
        url: seededUrl,
        width: raw.width,
        height: raw.height,
        roi: { x: 0, y: 0, width: raw.width, height: raw.height },
        request: { documentId: props.documentId, layerId: props.layerId, sessionRevision: props.sessionRevision, token: ++tokenRef.current },
        image: maskImage,
        maskImage,
        maskUrl: seededUrl,
      })
      const request = { documentId: props.documentId, layerId: props.layerId, sessionRevision: props.sessionRevision, token: tokenRef.current }
      const applied = await props.applyMaskResult(seededUrl, raw.width, raw.height, () => current(request))
      /*
       * 即时写入的宿主（主画布）写完就清掉预览与笔迹。
       *
       * 蒙版已经落到文档里，画布会自己重绘；预览层继续留着只会把蒙版图盖在画面上，
       * 看起来像"涂出一块白斑"。
       */
      if (applied && props.clearAfterApply) clear()
      return
    }
    if (!props.processor || !capability || nextStrokes.length === 0) return
    /*
     * 计时：每一步单独记账。
     *
     * 落笔到出预览的延迟被怀疑是 Rust 算得慢，但在拿到分段数据前无法判断
     * 时间到底花在算法上还是花在周边的 PNG 编解码上。
     */
    const marks: Array<[string, number]> = []
    let last = performance.now()
    const mark = (label: string): void => {
      const now = performance.now()
      marks.push([label, Math.round(now - last)])
      last = now
    }
    const flush = (): void => {
      const total = marks.reduce((sum, [, ms]) => sum + ms, 0)
      // eslint-disable-next-line no-console
      console.debug('[brush] total', Math.round(total), 'ms |', marks.map(([k, v]) => `${k} ${v}`).join(' · '))
    }
    setSolving(true)
    setError(null)
    const hasForeground = nextStrokes.some((stroke) => stroke.kind === 'foreground')
    const hasBackground = nextStrokes.some((stroke) => stroke.kind === 'background')
    const token = ++tokenRef.current
    const request: MagicBrushRequestIdentity = {
      documentId: props.documentId,
      layerId: props.layerId,
      sessionRevision: props.sessionRevision,
      token,
    }
    try {
      const [source, rawMask] = await Promise.all([props.getSource(), props.getMaskSource()])
      mark('source+mask')
      if (!source || !rawMask || !current(request)) return
      const mask = await maskSourceToAlpha(rawMask)
      mark('maskToAlpha')
      if (!current(request)) return
      const nextRoi = magicBrushRoi(nextStrokes, source.width, source.height)
      if (!nextRoi) return
      await props.processor.initialize()
      mark('init')
      if (!current(request)) return
      const result = await props.processor.guidedMatting({
        source,
        mask,
        roi: nextRoi,
        prompts: await (async () => {
          const prompts = magicBrushPrompts(nextStrokes)
          const synthesized = await synthesizeMissingPrompt(mask, prompts, nextRoi)
          return synthesized ? [...prompts, synthesized] : prompts
        })(),
        mode: 'matte',
        /*
         * 两个工具的区别就在这里。
         *
         * `unknownBandRadius` 是"围绕初始蒙版边缘、允许被改写的未知带"。
         *
         * - 边缘精修：带 = 边缘带宽度，只处理蒙版边界向外那一圈（毛发、毛边）。
         * - 魔法笔刷：带要覆盖整块 ROI，用户才能在任意位置扩展或删除蒙版。
         *
         * 之前魔法笔刷传的是 4px，等于把自己限制在蒙版边缘 4 像素内——
         * 于是两个工具行为几乎一样。
         */
        unknownBandRadius: edgeMode
          ? edgeRefineUnknownBand(edgeBand)
          : Math.ceil(Math.hypot(nextRoi.width, nextRoi.height)),
      })
      mark('matting')
      if (!current(request)) return
      const url = await toDataUrl(result.blob)
      mark('blob→dataUrl')
      if (!current(request)) return
      const alphaMatteUrl = await toAlphaMatte(url)
      const image = await loadImage(alphaMatteUrl)
      mark('alphaMatte')
      const luminanceUrl = await toLuminanceMask(url)
      mark('luminance')
      /*
       * 合成顺序：先叠算法结果，最后**再写一次用户笔迹**。
       *
       * 之前是先写笔迹、再用算法结果覆盖 ROI——算法在工作带内认为"这里是背景"，
       * 就把用户「保留」的笔迹整片盖掉。用户明确画出的意图不该被算法推翻。
       */
      const compositedMaskUrl = await composeMaskResult(rawMask, luminanceUrl, nextRoi, edgeMode ? edgeRefineUnknownBand(edgeBand) : undefined)
      mark('compose')
      /*
       * 两个工具在"笔迹要不要直接写进蒙版"上必须分开。
       *
       * 魔法笔刷：要。它就是让用户在任意位置扩/删蒙版，笔迹即结果。
       * 边缘精修：不要。它的作用范围只有"蒙版边缘 + 边缘带"，硬写笔迹会
       * 绕过这条限制——在远处涂一笔也会凭空长出内容，那就退化成魔法笔刷了。
       * 它的笔迹只是喂给求解器的提示（`prompts`），结果由已知带内的 matte 决定。
       */
      const maskUrl = edgeMode
        ? compositedMaskUrl
        : await applyPromptSeedsToMaskUrl(
            { blob: await (await fetch(compositedMaskUrl)).blob(), width: rawMask.width, height: rawMask.height, mimeType: 'image/png' },
            nextStrokes,
            softness,
          )
      if (!current(request)) return
      /*
       * 预览必须画"最终要写入的蒙版"，而不是算法原始结果。
       *
       * 两者不同：`maskUrl` 含用户笔迹（保留/删除），而 `image` 只是 matte。
       * 之前魔法笔刷的画面上看不到笔迹的效果——保留区域显示成半透明，
       * 用户以为笔迹没生效，其实只是预览没画它。
       */
      mark('seeds')
      const maskImage = await loadImage(await toAlphaMatte(maskUrl))
      mark('previewAlpha')
      flush()
      if (!current(request)) return
      setPreview({ url, width: result.width, height: result.height, roi: nextRoi, request, image, maskImage, maskUrl })
      /*
       * 直接写入，与魔法笔刷一致。
       *
       * 两个工具在同一个工具条里，一个即时生效、另一个只出预览且没有确认入口，
       * 用户看到的就是"一个能用、一个不能用"。
       */
      const applied = await props.applyMaskResult(maskUrl, rawMask.width, rawMask.height, () => current(request))
      if (applied) clear()
    } catch (cause) {
      if (current(request)) {
        const message = cause instanceof Error ? cause.message : String(cause)
        setError(hasForeground && hasBackground
          ? message
          : t('panel.canvasforge.builtin.layers.editor.edgeRefine.needBothPrompts'))
      }
    } finally {
      if (tokenRef.current === token) setSolving(false)
    }
  }

  /*
   * 笔迹一律按**文档坐标**记录。
   *
   * 画面上的笔迹画在文档空间的浮层上，所以绘制必须用文档坐标；
   * 写蒙版时才换算到蒙版像素空间（见 solve 里的 maskStrokes）。
   * 之前把换算塞在这里，导致"笔迹位置"和"鼠标位置"错开。
   */
  const mapPointer = (event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | undefined => {
    const host = hostRef.current
    return host ? docPoint(host, event.clientX, event.clientY) : undefined
  }

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!active || unavailable) return
    const point = mapPointer(event)
    if (!point) return
    /*
     * 必须拦下冒泡。
     *
     * 涂抹层浮在 Leafer 画布之上，事件继续冒泡下去会被编辑器当成拖拽手势，
     * 于是「画一笔」变成「把图片拖走」。
     */
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerIdRef.current = event.pointerId
    drawingRef.current = { kind, radius, points: [point] }
    setPreview(null)
    redraw()
  }

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!drawingRef.current) return
    event.stopPropagation()
    const point = mapPointer(event)
    if (!point) return
    const points = drawingRef.current.points
    const last = points[points.length - 1]!
    if (Math.hypot(point.x - last.x, point.y - last.y) < Math.max(1, radius / 4)) return
    points.push(point)
    redraw()
  }

  const finishStroke = (event?: React.PointerEvent<HTMLCanvasElement>): void => {
    /*
     * 释放指针捕获。
     *
     * `setPointerCapture` 之后如果不释放，指针会一直锁在这个 canvas 上：
     * 用户随后点击顶部参数栏、工具栏、右侧面板都不会生效，唯独画布还有反应
     * ——因为画布正是拿着捕获的那个元素。
     */
    if (event) {
      event.stopPropagation()
      pointerIdRef.current = null
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // 捕获可能已被浏览器回收；释放失败不影响落笔结果。
      }
    }
    const drawing = drawingRef.current
    drawingRef.current = null
    if (!drawing || drawing.points.length === 0) return
    const next = [...strokesRef.current, drawing]
    strokesRef.current = next
    setStrokes(next)
    void solve(next)
  }

  /** 当前按住的手指/鼠标指针 id；用于在非正常结束时兜底释放捕获。 */
  const pointerIdRef = useRef<number | null>(null)

  const releaseCapturedPointer = (): void => {
    const id = pointerIdRef.current
    pointerIdRef.current = null
    const canvas = canvasRef.current
    if (id === null || !canvas) return
    try {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    } catch {
      // 捕获可能已被回收，忽略。
    }
  }

  const clear = (): void => {
    releaseCapturedPointer()
    tokenRef.current += 1
    strokesRef.current = []
    setStrokes([])
    setPreview(null)
    setSolving(false)
    setError(null)
  }

  const cancel = (): void => {
    clear()
    setActive(false)
    props.onClose?.()
  }

  const confirm = async (): Promise<void> => {
    const value = previewRef.current
    if (!value || !current(value.request)) return
    const applied = await props.applyMaskResult(value.maskUrl, value.width, value.height, () => (
      tokenRef.current === value.request.token && isMagicBrushRequestCurrent(value.request, currentRef.current)
    ))
    if (!applied) return
    clear()
    setActive(false)
    props.onClose?.()
  }

  useEffect(() => {
    setMagicBrushRuntime(host, {
      solving,
      hasPreview: Boolean(preview),
      error,
      unavailable,
    })
  }, [error, preview, solving, unavailable])

  /*
   * 参数栏（顶部）通过 store 请求动作，这里执行。
   *
   * 取到即执行一次——动作被重复执行会让一次「确认抠图」变成两次提交。
   */
  useEffect(() => {
    const action = consumeMagicBrushAction(host)
    if (!action) return
    if (action === 'clear') clear()
    else if (action === 'cancel') cancel()
    else if (action === 'confirm' && preview) void confirm()
  })

  return (
    <div ref={hostRef} className="canvasforge-magic-brush-layer" data-canvasforge-magic-brush-layer data-magic-brush-active={active}>
      <canvas
        ref={canvasRef}
        className="canvasforge-magic-brush-canvas"
        data-canvasforge-magic-brush-canvas
        data-canvasforge-magic-brush-preview={preview ? 'true' : undefined}
        style={{ pointerEvents: active && props.interactive !== false ? 'auto' : 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
      />
      {!props.hideControls && <div className="canvasforge-magic-brush-controls">
        {!props.forceEdgeMode && (
          <button
            type="button"
            data-canvasforge-magic-brush-toggle
            aria-pressed={active}
            disabled={unavailable || solving}
            onClick={() => { if (active) cancel(); else { setActive(true); setError(null) } }}
          >
            {t('panel.canvasforge.builtin.layers.editor.magicBrush.toggle')}
          </button>
        )}
        {/*
          * forceEdgeMode 的宿主（遮罩编辑器）只做边缘精修，开关本身没有意义：
          * 打开窗口就是进入这个模式。留着它等于给用户一个"关掉当前功能"的按钮。
          */}
        {!props.forceEdgeMode && (
          <button
            type="button"
            data-canvasforge-edge-refine-toggle
            aria-pressed={active && edgeMode}
            disabled={unavailable || solving}
            onClick={() => {
              if (active && edgeMode) { cancel(); return }
              clear()
              setTool('edge')
              setActive(true)
              setError(null)
            }}
          >
            {t('panel.canvasforge.builtin.layers.editor.edgeRefine.toggle')}
          </button>
        )}
        {/*
          * 保留 / 删除 是同一个动作的两个方向，所以做成 segment 而不是两个按钮。
          *
          * 语义（用户确认）：AI 抠掉的部分可以用「保留」抹回来，AI 多留的部分
          * 用「删除」抹掉。它们是互斥模式，不是两个独立命令。
          */}
        <span className="canvasforge-segment" role="radiogroup" aria-label={t('panel.canvasforge.builtin.layers.editor.magicBrush.kind')}>
          <button
            type="button"
            role="radio"
            aria-checked={kind === 'foreground'}
            data-active={kind === 'foreground'}
            data-canvasforge-magic-brush-kind="foreground"
            disabled={!active}
            onClick={() => { kindRef.current = 'foreground'; setKind('foreground') }}
          >
            {t('panel.canvasforge.builtin.layers.editor.magicBrush.keep')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={kind === 'background'}
            data-active={kind === 'background'}
            data-canvasforge-magic-brush-kind="background"
            disabled={!active}
            onClick={() => { kindRef.current = 'background'; setKind('background') }}
          >
            {t('panel.canvasforge.builtin.layers.editor.magicBrush.remove')}
          </button>
        </span>
        <label>
          {t('panel.canvasforge.builtin.layers.editor.magicBrush.radius')}
          <input
            type="range"
            min={4}
            max={128}
            step={4}
            value={radius}
            data-canvasforge-magic-brush-radius
            disabled={!active}
            onChange={(event) => setRadius(Number(event.target.value))}
          />
          <span>{radius}</span>
        </label>
        {edgeMode && (
          <>
            <label>
              {t('panel.canvasforge.builtin.layers.editor.edgeRefine.edgeBand')}
              <input type="range" min={1} max={16} step={1} value={edgeBand} data-canvasforge-edge-refine-band disabled={!active} onChange={(event) => setEdgeBand(Number(event.target.value))} />
              <span>{edgeBand}</span>
            </label>
            <label>
              {t('panel.canvasforge.builtin.layers.editor.edgeRefine.softness')}
              <input type="range" min={0} max={100} step={5} value={softness} data-canvasforge-edge-refine-softness disabled={!active} onChange={(event) => setSoftness(Number(event.target.value))} />
            </label>
            <label>
              {t('panel.canvasforge.builtin.layers.editor.edgeRefine.preview')}
              <select data-canvasforge-edge-refine-preview value={previewMode} onChange={(event) => setPreviewMode(event.target.value as typeof previewMode)}>
                <option value="overlay">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewOverlay')}</option>
                <option value="black-white">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewBlackWhite')}</option>
                <option value="transparent">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewTransparent')}</option>
                <option value="onion-skin">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.previewOnionSkin')}</option>
              </select>
            </label>
          </>
        )}
        {edgeMode && (
          <span className="canvasforge-edge-decontaminate" data-canvasforge-edge-decontaminate-controls>
            <label>
              <input
                type="checkbox"
                data-canvasforge-edge-decontaminate
                checked={decontaminateEnabled}
                disabled={!props.decontaminateCapable}
                onChange={(event) => setDecontaminateEnabled(event.target.checked)}
              />
              {t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminate')}
            </label>
            {decontaminateEnabled && (
              <>
                <input
                  type="color"
                  aria-label={t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateColor')}
                  data-canvasforge-edge-decontaminate-color
                  value={decontaminateColor}
                  onChange={(event) => setDecontaminateColor(event.target.value)}
                />
                <label>
                  {t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateStrength')}
                  <input type="range" min={0} max={1} step={0.05} data-canvasforge-edge-decontaminate-strength value={decontaminateStrength} onChange={(event) => setDecontaminateStrength(Number(event.target.value))} />
                </label>
                <span className="canvasforge-context-options-text">{t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateHint')}</span>
              </>
            )}
          </span>
        )}
        <button type="button" data-canvasforge-magic-brush-clear disabled={!active || solving || strokes.length === 0} onClick={clear}>
          {t('panel.canvasforge.builtin.layers.editor.magicBrush.clear')}
        </button>
        <button type="button" data-canvasforge-magic-brush-cancel disabled={!active || solving} onClick={cancel}>
          {t('panel.canvasforge.builtin.layers.editor.magicBrush.cancel')}
        </button>
        <button type="button" data-canvasforge-magic-brush-confirm disabled={!preview || solving} onClick={() => { void confirm() }}>
          {t('panel.canvasforge.builtin.layers.editor.magicBrush.confirm')}
        </button>
        <span role="status" data-canvasforge-magic-brush-status>
          {unavailable
            ? t('panel.canvasforge.builtin.layers.editor.magicBrush.unavailable')
            : solving
              ? t(edgeMode ? 'panel.canvasforge.builtin.layers.editor.edgeRefine.solving' : 'panel.canvasforge.builtin.layers.editor.magicBrush.solving')
              : error
                ? error
                : preview
                  ? t(edgeMode ? 'panel.canvasforge.builtin.layers.editor.edgeRefine.previewReady' : 'panel.canvasforge.builtin.layers.editor.magicBrush.previewReady')
                  : active
                    ? t(edgeMode ? 'panel.canvasforge.builtin.layers.editor.edgeRefine.hint' : 'panel.canvasforge.builtin.layers.editor.magicBrush.hint')
                    : t('panel.canvasforge.builtin.layers.editor.magicBrush.idle')}
        </span>
      </div>}
    </div>
  )
}
