import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import type { ToolOptionsProps, ToolPresentationDefinition } from '../plugins/types.js'
import { useEditor } from '../editor/editor-context.js'
import { QuickProperties } from './quick-properties.js'
import { useI18n } from '../../i18n/index.js'
import { exportDocumentFileName, exportDocumentPng, type ExportDocumentBackground, type ExportDocumentResult, type ExportFormat } from '../export/export-document.js'
import { exportAnimatedGif, exportAnimatedPng } from '../export/apng-document-export.js'
import { buildRenderRequestAsync } from '../../core/render/render-request.js'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import { loadFirstAvailableFont } from '../fonts/font-bytes.js'
import { ExportPreviewDialog } from './export-preview-dialog.js'
import { exportAnimatedWebp } from '../export/animated-webp.js'
import type { RgbaImage } from '../selection/selection-wand.js'
import { BACKGROUND_PREVIEW_MODES } from '../../engine/types.js'
import { useSyncExternalStore } from 'react'
import {
  getFillColors,
  setFillBackground as setFillBackgroundShared,
  setFillForeground as setFillForegroundShared,
  setFillKind as setFillKindShared,
  setFillSource,
  subscribeFillColors,
  type FillKind,
  type FillSource,
} from '../fill/fill-colors.js'
import {
  createShapeFillPatches,
  createStripePatternDataUrl,
  gradientPaint,
  linearPaintFromDrag,
  patternPaint,
  radialPaint,
  radialPaintFromDrag,
  solidPaint,
  type DragPoints,
} from '../fill/fill-shape.js'
import { resolveFillTarget } from '../fill/fill-target.js'
import { loadPatternSource } from '../fill/pattern-source.js'
import { UPLOADED_PATTERN_ASSET_ID } from '../fill/fill-shape.js'
import { setFillPattern } from '../fill/fill-colors.js'
import { FILL_TOOL_ID } from '../plugins/builtin/fill-tool.js'
import { createFillPatches, createSolidColorDataUrl, type FillPlacement } from '../fill/fill-document.js'
import { createGradientFillDataUrl, createGradientFillDataUrlFromPoints, gradientPreviewCss, validateFillGradientStops, type GradientKind, type GradientStopInput } from '../fill/gradient-fill.js'
import { endGradientDragApply, getGradientDragArm, setGradientDragArm, subscribeGradientDrag, tryBeginGradientDragApply, type GradientDragArm, type GradientDragRequest } from '../fill/gradient-drag.js'
import { resolveFillSelectionSnapshot, resolveFillSelectionSnapshotFromCoverage, type FillSelectionBounds } from '../fill/fill-selection.js'
import { documentSelectionAssetId } from '../selection/selection-document-space.js'
import { coverageToPngDataUrl } from '../selection/selection-overlay-geometry.js'
import { WarpOptionsBar } from '../warp/warp-options-bar.js'
import type { WarpSessionStatus } from '../warp/warp-session.js'
import { TextureOptionsBar } from '../texture/texture-options-bar.js'
import type { TextureSessionStatus } from '../texture/texture-session.js'

interface ContextOptionsBarProps {
  activeTool: ToolPresentationDefinition | null
  /**
   * 是否渲染内置的导出控件（背景选择 + 导出按钮）。
   *
   * Host 若在自己的顶栏提供更完整的导出面板（格式、压缩、文件名），
   * 传 `false` 避免同一能力出现两个入口——这正是本文档反复强调的
   * "每个能力只留一个明显入口"。
   */
  showExportControls?: boolean
}

function UndoIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 8 L7 5 L7 11 Z" fill="currentColor" />
      <path d="M7 8 L12 8 A3 3 0 0 1 15 11" stroke="currentColor" strokeWidth="1.5" fill="none" />
    </svg>
  )
}

function RedoIcon(): React.ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M12 8 L9 5 L9 11 Z" fill="currentColor" />
      <path d="M9 8 L4 8 A3 3 0 0 1 1 11" stroke="currentColor" strokeWidth="1.5" fill="none" />
    </svg>
  )
}

/**
 * 会话是否「没有进行中的草稿」（idle 或已应用）。
 *
 * 入口失败提示（noticeKey）只在没有草稿时占用参数栏：提示不会被自动清掉，
 * 若不要求"两边都空闲"，一次旧失败会永久压住之后打开的参数栏。
 */
function isSessionIdle(status: WarpSessionStatus | TextureSessionStatus): boolean {
  return status === 'idle' || status === 'applied'
}

export function ContextOptionsBar({
  activeTool,
  showExportControls,
}: ContextOptionsBarProps): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()
  /**
   * AI 候选入口开关。
   *
   * 当前实现基于分割掩码，只能提供"主体在哪"，无法提供曲面信息，
   * 实测生成的控制点对正式图片几乎无意义。默认隐藏，
   * `?warp-candidate=1` 可恢复（供开发与后续接入深度模型后重启）。
   */
  const warpCandidateEnabled = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('warp-candidate') === '1'
  const OptionsComponent = activeTool?.optionsComponent as
    | ComponentType<ToolOptionsProps>
    | undefined
  /**
   * 参数栏正文：贴图草稿 → 变形草稿 → 工具选项 → 兜底。
   *
   * 用早返回而不是嵌套三元：这条链原来有四层，任何一层条件写错都只表现为"参数栏空白"，
   * 而且入口提示曾经被塞进同一条链里，导致另一侧有草稿时提示无处显示。
   */
  const renderSessionContent = (): React.ReactNode => {
    if (!isSessionIdle(editor.textureSession.status)) {
      return (
        <TextureOptionsBar
          state={editor.textureSession}
          onChangeProjection={(projection) => editor.dispatchTexture({ type: 'setProjection', projection })}
          onChangePlane={(patch) => {
            const plane = editor.textureSession.draft?.plane
            if (!plane) return
            editor.dispatchTexture({
              type: 'setPlane',
              plane: {
                offset: patch.offset ?? plane.offset,
                scale: patch.scale ?? plane.scale,
                rotation: patch.rotation ?? plane.rotation,
              },
            })
          }}
          onChangeOpacity={(opacity) => editor.dispatchTexture({ type: 'setOpacity', opacity })}
          onChangeBlendMode={(blendMode) => editor.dispatchTexture({ type: 'setBlendMode', blendMode })}
          maskOptions={editor.textureMaskOptions}
          onChangeMask={(maskAssetId) => editor.dispatchTexture({ type: 'setMaskAsset', maskAssetId })}
          onReset={() => editor.dispatchTexture({ type: 'reset' })}
          onApply={() => { void editor.applyTexture() }}
          onCancel={() => editor.cancelTexture()}
        />
      )
    }
    if (!isSessionIdle(editor.warpSession.status)) {
      return (
        <WarpOptionsBar
          state={editor.warpSession}
          selectedControlId={editor.warpControlId}
          onChangeGridSize={(columns, rows) => editor.dispatchWarp({ type: 'setGridSize', columns, rows })}
          onChangeQuality={(previewQuality, renderQuality) => editor.dispatchWarp({ type: 'setQuality', previewQuality, renderQuality })}
          onMoveSelectedControl={(position) => {
            if (editor.warpControlId) {
              editor.dispatchWarp({ type: 'moveControlPoint', pointId: editor.warpControlId, position })
            }
          }}
          onResetGrid={() => editor.dispatchWarp({ type: 'resetGrid' })}
          // AI 候选默认**不显示**：当前实现基于分割掩码，无法提供曲面信息，
          // 实测效果不稳定，已按用户要求隐藏。加 `?warp-candidate=1` 可恢复用于开发。
          {...(warpCandidateEnabled ? { onProposeCandidate: () => { void editor.proposeWarpCandidate() } } : {})}
          candidateBusy={editor.warpCandidateBusy}
          onAcceptCandidate={() => editor.dispatchWarp({ type: 'acceptCandidate' })}
          onRejectCandidate={() => editor.dispatchWarp({ type: 'setCandidate', candidate: null })}
          onApply={() => { void editor.applyWarp() }}
          onCancel={() => editor.cancelWarp()}
        />
      )
    }
    if (activeTool && OptionsComponent) return <OptionsComponent toolId={activeTool.toolId} />
    return (
      <span className="canvasforge-context-options-text">
        {activeTool
          ? (activeTool.labelKey ? t(activeTool.labelKey) : activeTool.label)
          : t('editor.contextOptions.noTool')}
      </span>
    )
  }

  // E2-EXPORT-01：文档离屏 PNG 导出（合成走 composeDocumentImage，最终编码走 Rust/WASM）。
  const [exporting, setExporting] = useState(false)
  const [exportingGif, setExportingGif] = useState(false)
  const [preview, setPreview] = useState<{ bytes: Uint8Array; width: number; height: number; mimeType: string; extension: string; fontNote?: string } | null>(null)

  /**
   * M13：用 Rust 渲染器出预览。
   *
   * 返回 undefined 表示这条路走不通（没有 processor.renderDocument、文档含渲染器不支持的图层、
   * 或缺字体）——此时**回退到原有的 Leafer 导出**，但绝不假装两者一致。
   */
  const renderParityPreview = useCallback(async (): Promise<
    { bytes: Uint8Array; width: number; height: number; mimeType: string; extension: string; fontNote?: string } | undefined
  > => {
    const processor = editor.processor
    if (!processor?.renderDocument) return undefined

    const textLayers = Object.values(editor.document.layers).filter((layer) => layer.type === 'text')
    let fontBase64: string | undefined
    let fontNote: string | undefined
    if (textLayers.length > 0) {
      const families = Array.from(
        new Set(textLayers.map((layer) => (layer as { fontFamily?: string }).fontFamily ?? 'sans-serif')),
      )
      const loaded = await loadFirstAvailableFont(families)
      if (!loaded) return undefined
      fontBase64 = loaded.base64
      fontNote = t('editor.export.preview.font', { family: loaded.family, file: loaded.file })
    }

    // 导入的图片是 IndexedDB 的 local 源，渲染器只认字节，必须在这里解析。
    const resolveAssetBase64 = async (assetId: string): Promise<string | undefined> => {
      const asset = editor.document.assets[assetId]
      const url = resolveDocumentAssetUrl(asset)
      if (!url) return undefined
      try {
        const response = await fetch(url)
        if (!response.ok) return undefined
        const bytes = new Uint8Array(await response.arrayBuffer())
        let binary = ''
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
        }
        return btoa(binary)
      } catch {
        return undefined
      }
    }

    const built = await buildRenderRequestAsync(editor.document, { fontBase64, resolveAssetBase64 })
    if (!built.request) return undefined

    const result = await processor.renderDocument(built.request)
    if (!result.ok) return undefined
    return {
      bytes: result.png,
      width: result.width,
      height: result.height,
      mimeType: 'image/png',
      extension: 'png',
      ...(fontNote ? { fontNote } : {}),
    }
  }, [editor.document, editor.processor, t])

  /** 确认导出：原样落盘预览字节，不重新渲染。 */
  const handleConfirmPreview = useCallback((): void => {
    if (!preview) return
    const url = URL.createObjectURL(new Blob([preview.bytes as unknown as BlobPart], { type: preview.mimeType }))
    const anchor = document.createElement('a')
    anchor.href = url
    const baseName = exportDocumentFileName({ name: editor.document.metadata.name, id: editor.document.id }).replace(/\.png$/i, '')
    anchor.download = baseName + '.' + preview.extension
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
    setPreview(null)
  }, [editor.document, preview])


  const [exportError, setExportError] = useState<{ code: string; detail?: string } | null>(null)
  const [exportFormat, setExportFormat] = useState<ExportFormat>('image/png')
  const [exportQuality, setExportQuality] = useState(90)
  const [exportBackgroundKind, setExportBackgroundKind] = useState<'document' | 'transparent' | 'custom-color' | 'custom-image'>('document')
  const [exportCustomColor, setExportCustomColor] = useState('#ffffff')
  const [exportCustomImage, setExportCustomImage] = useState<RgbaImage | undefined>()
  const [previewBackgroundError, setPreviewBackgroundError] = useState(false)
  // CUT-07-FILL-01：填充颜色只是工具设置（不进文档/History）；每次填充一次 applyPatches。
  // 前景/背景色是编辑器级共享状态：左侧工具条下方的色块也读写同一份。
  const fillColors = useSyncExternalStore(subscribeFillColors, getFillColors, getFillColors)
  const fillForeground = fillColors.foreground
  const fillBackground = fillColors.background
  const fillSource: FillSource = fillColors.source
  const shapeKind: FillKind = fillColors.kind
  const patternSource = fillColors.pattern
  const setFillForeground = setFillForegroundShared
  const setFillBackground = setFillBackgroundShared
  /** 填充参数默认收起：选定颜色后大多数人只想点"填充前景"，不需要看见渐变设置。 */
  const [fillPanelOpen, setFillPanelOpen] = useState(true)
  const [fillKind, setFillKind] = useState<'solid' | GradientKind>('solid')
  const [gradientStops, setGradientStops] = useState<readonly GradientStopInput[]>([
    { offset: 0, color: '#ffffff' },
    { offset: 1, color: '#000000' },
  ])
  const [fillGradientAngle, setFillGradientAngle] = useState(90)
  const [fillCenterX, setFillCenterX] = useState(0.5)
  const [fillCenterY, setFillCenterY] = useState(0.5)
  const [fillRadius, setFillRadius] = useState(0.5)
  const [fillSettingsOpen, setFillSettingsOpen] = useState(false)
  const updateStop = useCallback((index: number, patch: Partial<GradientStopInput>): void => {
    setGradientStops((current) => current.map((stop, stopIndex) => stopIndex === index ? { ...stop, ...patch } : stop))
  }, [])
  const setGradientEndpoint = useCallback((endpoint: 'start' | 'end', color: string): void => {
    setGradientStops((current) => current.length < 2 ? current : current.map((stop, index) => {
      if (endpoint === 'start' ? index !== 0 : index !== current.length - 1) return stop
      return { ...stop, color }
    }))
  }, [])
  const addStop = useCallback((): void => {
    setGradientStops((current) => {
      if (current.length >= 4) return current
      const offsets = current.map((stop) => stop.offset)
      let candidate = 0.5
      for (const step of [0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875]) {
        if (!offsets.some((offset) => Math.abs(offset - step) < 0.001)) { candidate = step; break }
      }
      return [...current, { offset: candidate, color: '#888888' }]
    })
  }, [])
  const removeStop = useCallback((index: number): void => {
    setGradientStops((current) => current.length <= 2 ? current : current.filter((_, stopIndex) => stopIndex !== index))
  }, [])
  const gradientError = validateFillGradientStops(gradientStops)
  const [fillDragPlacement, setFillDragPlacement] = useState<FillPlacement>('foreground')
  const [gradientArm, setGradientArmState] = useState<GradientDragArm | null>(() => getGradientDragArm())

  /*
   * 形状模式下，渐变类型自动进入"拖拽就绪"。
   *
   * 位图路径要用户先点一次「拖拽」按钮才 armed；形状路径没有那个按钮，
   * 选到渐变类型后直接在画布上拉一条线就应该出渐变——拖一条线比先按按钮
   * 再拖少一步，也是所有图形软件里渐变的默认交互。
   */
  useEffect(() => {
    if (editor.activeToolId !== FILL_TOOL_ID) return
    if (fillSource !== 'default') return
    if (shapeKind !== 'gradient' && shapeKind !== 'radial') return
    setGradientDragArm({
      kind: shapeKind === 'radial' ? 'radial' : 'linear',
      stops: [
        { offset: 0, color: fillForeground },
        { offset: 1, color: '#000000' },
      ],
      placement: 'foreground',
      color: fillForeground,
    })
    return () => setGradientDragArm(null)
  }, [editor.activeToolId, fillForeground, fillSource, shapeKind])
  const [filling, setFilling] = useState(false)
  const [fillError, setFillError] = useState<'invalid' | 'no-selection-asset' | 'empty-selection' | null>(null)
  useEffect(() => subscribeGradientDrag(() => setGradientArmState(getGradientDragArm())), [])
  useEffect(() => {
    if (fillKind === 'solid') setGradientDragArm(null)
  }, [fillKind])
  // FILL-BOUNDS-01：仅测试 hook，返回填充图层尺寸/位置/蒙版供 E2E 断言。
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('fill-bounds-test') !== '1') return
    const read = (): { layers: Array<{ id: string; name: string; size: { width: number; height: number }; transform: { x: number; y: number }; mask?: { assetId?: string }; asset?: { width?: number; height?: number } }> } => ({
      layers: Object.values(editor.document.layers)
        .filter((layer) => layer.type === 'image' && layer.name.startsWith('Fill '))
        .map((layer) => layer.type === 'image' ? {
          id: layer.id,
          name: layer.name,
          size: { width: layer.size.width, height: layer.size.height },
          transform: { x: layer.transform.x, y: layer.transform.y },
          ...(layer.mask ? { mask: { assetId: layer.mask.assetId } } : {}),
          ...(editor.document.assets[layer.assetId] ? { asset: { width: editor.document.assets[layer.assetId]!.width, height: editor.document.assets[layer.assetId]!.height } } : {}),
        } : null)
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)),
    })
    ;(window as unknown as { __CANVASFORGE_FILL_BOUNDS_TEST__?: unknown }).__CANVASFORGE_FILL_BOUNDS_TEST__ = { getFillLayers: read }
    return () => { delete (window as unknown as { __CANVASFORGE_FILL_BOUNDS_TEST__?: unknown }).__CANVASFORGE_FILL_BOUNDS_TEST__ }
  }, [editor.document])

  const canExport = Boolean(editor.processor?.export)
  const handleExportPng = useCallback(async (): Promise<void> => {
    if (!canExport || exporting) return
    setExporting(true)
    setExportError(null)
    try {
      // M13：先走 Rust 渲染预览——用户确认的那张图就是最终文件的字节。
      if (exportFormat === 'image/png') {
        const rendered = await renderParityPreview()
        if (rendered) {
          setPreview(rendered)
          return
        }
      }
      let background: ExportDocumentBackground | undefined
      if (exportBackgroundKind === 'transparent') background = { kind: 'transparent' }
      else if (exportBackgroundKind === 'custom-color') background = { kind: 'custom-color', color: exportCustomColor }
      else if (exportBackgroundKind === 'custom-image') {
        if (!exportCustomImage) { setExportError({ code: 'failed' }); return }
        background = { kind: 'custom-image', image: exportCustomImage, fit: 'cover' }
      }
      const engine = editor.engine
      let result: ExportDocumentResult = await exportDocumentPng({
        document: editor.document,
        processor: editor.processor,
        background,
        format: exportFormat,
        ...(exportFormat === 'image/png' ? {} : { quality: exportQuality }),
        ...(engine?.renderDocumentRgba
          ? { renderRgba: (options: { transparent: boolean }) => engine.renderDocumentRgba!(options) }
          : {}),
      })
      // 文档里存在 APNG 图层时：PNG → 动画 APNG；WebP → 动画 WebP。
      if ((exportFormat === 'image/png' || exportFormat === 'image/webp') && editor.processor && engine) {
        try {
          const animated = exportFormat === 'image/png'
            ? await exportAnimatedPng({ document: editor.document, processor: editor.processor, engine, background })
            : await exportAnimatedWebp({ document: editor.document, processor: editor.processor, engine, background })
          if (animated) {
            result = { ok: true, blob: animated.blob, width: animated.width, height: animated.height, byteLength: animated.blob.size }
          }
        } catch {
          // 动画编码失败不静默降级为静态图。
          result = { ok: false, error: 'failed', detail: 'animated-export-failed' }
        }
      }
      if (!result.ok) { setExportError({ code: result.error, detail: result.detail }); return }
      const url = URL.createObjectURL(result.blob)
      const anchor = document.createElement('a')
      anchor.href = url
      const baseName = exportDocumentFileName({ name: editor.document.metadata.name, id: editor.document.id }).replace(/\.png$/i, '')
      const extension = exportFormat === 'image/jpeg' ? 'jpg' : exportFormat === 'image/webp' ? 'webp' : 'png'
      anchor.download = `${baseName}.${extension}`
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (error) {
      setExportError({ code: 'failed', detail: error instanceof Error ? error.message : undefined })
    } finally {
      setExporting(false)
    }
  }, [canExport, editor.document, editor.engine, editor.processor, exportBackgroundKind, exportCustomColor, exportCustomImage, exportFormat, exportQuality, exporting])

  const canExportGif = Boolean(editor.processor?.exportGif && editor.engine)
  /** M8：把 APNG 动图导出为 GIF。有损（256 色 / 1 位透明 / 延迟取整），仅供广泛分发场景。 */
  const handleExportGif = useCallback(async (): Promise<void> => {
    const processor = editor.processor
    const engine = editor.engine
    if (!canExportGif || exportingGif || !processor || !engine) return
    setExportingGif(true)
    setExportError(null)
    try {
      let background: ExportDocumentBackground | undefined
      if (exportBackgroundKind === 'transparent') background = { kind: 'transparent' }
      else if (exportBackgroundKind === 'custom-color') background = { kind: 'custom-color', color: exportCustomColor }
      else if (exportBackgroundKind === 'custom-image') {
        if (!exportCustomImage) { setExportError({ code: 'failed' }); return }
        background = { kind: 'custom-image', image: exportCustomImage, fit: 'cover' }
      }
      const animated = await exportAnimatedGif({ document: editor.document, processor, engine, background })
      if (!animated) { setExportError({ code: 'failed', detail: 'no-animation' }); return }
      // 与 PNG 一样先预览再落盘：GIF 有损，用户应当在写文件前看到量化后的观感。
      setPreview({
        bytes: new Uint8Array(await animated.blob.arrayBuffer()),
        width: animated.width,
        height: animated.height,
        mimeType: 'image/gif',
        extension: 'gif',
      })
    } catch (error) {
      setExportError({ code: 'failed', detail: error instanceof Error ? error.message : undefined })
    } finally {
      setExportingGif(false)
    }
  }, [canExportGif, editor.document, editor.engine, editor.processor, exportBackgroundKind, exportCustomColor, exportCustomImage, exportingGif])


  // 顶部参数栏的**隐藏式横向滚动条**：原生滚动条不占垂直空间；
  // 悬停/滚动/拖拽时才浮现浮层指示条，并提供**滚轮→横向滚动**与**拖拽滑块**两种操作。
  const contentRef = useRef<HTMLDivElement | null>(null)
  const scrollAreaRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const dragRef = useRef<{ pointerId: number; contentLeft: number; grabOffset: number; travel: number; maxScroll: number } | null>(null)
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null)
  const [active, setActive] = useState(false)
  const [dragging, setDragging] = useState(false)

  const showTemporarily = useCallback((duration = 900): void => {
    setActive(true)
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      if (!dragRef.current) setActive(false)
    }, duration)
  }, [])

  const syncThumb = useCallback((): void => {
    const element = contentRef.current
    if (!element) return
    const { scrollLeft, scrollWidth, clientWidth } = element
    if (scrollWidth <= clientWidth + 1) {
      setThumb(null)
      return
    }
    const width = Math.max(24, Math.round((clientWidth / scrollWidth) * clientWidth))
    const maxScroll = Math.max(1, scrollWidth - clientWidth)
    const left = Math.round((scrollLeft / maxScroll) * Math.max(0, clientWidth - width))
    setThumb({ left, width })
  }, [])

  useEffect(() => {
    const element = contentRef.current
    const area = scrollAreaRef.current
    if (!element || !area) return
    syncThumb()
    const onScroll = (): void => {
      syncThumb()
      showTemporarily()
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    // 滚轮→横向滚动（触控板横向 deltaX 原生可用；普通鼠标竖向滚轮映射为横向）。
    const onWheel = (event: WheelEvent): void => {
      if (element.scrollWidth <= element.clientWidth + 1) return
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (delta === 0) return
      event.preventDefault()
      element.scrollLeft += delta
      showTemporarily()
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => syncThumb())
    observer?.observe(element)
    const view = element.ownerDocument.defaultView
    view?.addEventListener('resize', syncThumb)
    return () => {
      element.removeEventListener('scroll', onScroll)
      area.removeEventListener('wheel', onWheel)
      observer?.disconnect()
      view?.removeEventListener('resize', syncThumb)
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    }
  }, [showTemporarily, syncThumb, activeTool?.toolId])

  // 拖拽浮层滑块（或点击轨道）→ 直接映射到 scrollLeft；轨道命中区 8px，滑块视觉 4px。
  // FIX-SCROLL-DIR：拖拽改为**位置式映射**（记录抓取偏移，滑块严格跟手）。
  // 旧实现用"起点 + 指针增量"换算：若 pointerdown 落在轨道上先做跳转，
  // 起点与滑块位置不一致时会出现漂移/反向的观感。
  // FIX-SCROLL-DIR：拖拽采用**位置式映射**且以内容盒为基准——与 `syncThumb` 的
  // 同一套坐标系计算（滑块左缘 = 指针 - 抓取偏移），保证滑块严格跟手、不漂移、不反向。
  const beginThumbDrag = useCallback((event: React.PointerEvent<HTMLDivElement>): void => {
    const element = contentRef.current
    if (!element || !thumb) return
    const area = event.currentTarget
    event.preventDefault()
    event.stopPropagation()
    area.setPointerCapture?.(event.pointerId)
    const contentRect = element.getBoundingClientRect()
    const maxScroll = Math.max(1, element.scrollWidth - element.clientWidth)
    const travel = Math.max(1, element.clientWidth - thumb.width)
    const pointerInContent = event.clientX - contentRect.left
    let grabOffset = pointerInContent - thumb.left
    // 点在轨道（滑块外）⇒ 先把滑块中心移到指针处，再以此为抓取点。
    if (grabOffset < 0 || grabOffset > thumb.width) {
      grabOffset = thumb.width / 2
      element.scrollLeft = Math.max(0, Math.min(1, (pointerInContent - grabOffset) / travel)) * maxScroll
      syncThumb()
    }
    dragRef.current = {
      pointerId: event.pointerId,
      contentLeft: contentRect.left,
      grabOffset: Math.max(0, Math.min(thumb.width, grabOffset)),
      travel,
      maxScroll,
    }
    setDragging(true)
    setActive(true)
  }, [syncThumb, thumb])

  useEffect(() => {
    if (!dragging) return
    const element = contentRef.current
    if (!element) return
    const onPointerMove = (event: PointerEvent): void => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      const thumbLeft = event.clientX - drag.contentLeft - drag.grabOffset
      element.scrollLeft = Math.max(0, Math.min(1, thumbLeft / drag.travel)) * drag.maxScroll
      syncThumb()
    }
    const end = (): void => {
      dragRef.current = null
      setDragging(false)
      showTemporarily(600)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [dragging, showTemporarily, syncThumb])

  // FILL-SELECTION-LIFECYCLE：以**活动选区状态**（pixelSelection）为准，而不是历史资产/缓存。
    const documentScopeActive = editor.editTarget?.kind !== 'mask'
    const activeSelectionDefinition = documentScopeActive ? editor.pixelSelection?.definition : undefined
    const hasDocumentSelection = Boolean(activeSelectionDefinition)
    const activeSelectionAssetId = activeSelectionDefinition?.kind === 'raster' ? activeSelectionDefinition.assetId : undefined
    // PS 习惯：画布上可见但尚未 Confirm 的选区草稿也应限制填充范围。
    const draftSelectionCoverage = documentScopeActive ? editor.selectionDraft.coverage : undefined
    const hasDraftSelection = Boolean(draftSelectionCoverage)
    const hasAnySelection = hasDocumentSelection || hasDraftSelection
  const canvasFillBounds: FillSelectionBounds = {
    x: 0,
    y: 0,
    width: Math.max(1, Math.round(editor.document.canvas.width)),
    height: Math.max(1, Math.round(editor.document.canvas.height)),
  }
  const applyFill = useCallback(async (
    placement: FillPlacement,
    paintForBounds: (bounds: FillSelectionBounds) => string | null,
    color: string,
  ): Promise<void> => {
    if (filling) return
    const selectionActive = hasAnySelection
    let selectionSnapshot: { dataUrl: string; width: number; height: number; bounds: FillSelectionBounds } | undefined
    if (selectionActive) {
      if (hasDocumentSelection) {
        const resolved = await resolveFillSelectionSnapshot({
          definition: activeSelectionDefinition,
          document: editor.document,
        })
        if (!resolved.snapshot) {
          setFillError(resolved.failure === 'empty-selection' ? 'empty-selection' : 'no-selection-asset')
          return
        }
        selectionSnapshot = resolved.snapshot
      } else if (draftSelectionCoverage
        && draftSelectionCoverage.width === editor.document.canvas.width
        && draftSelectionCoverage.height === editor.document.canvas.height) {
        const resolved = await resolveFillSelectionSnapshotFromCoverage(draftSelectionCoverage, editor.document)
        if (!resolved.snapshot) {
          setFillError(resolved.failure === 'empty-selection' ? 'empty-selection' : 'no-selection-asset')
          return
        }
        selectionSnapshot = resolved.snapshot
      } else {
        setFillError('no-selection-asset')
        return
      }
    }
    const bounds = selectionSnapshot?.bounds ?? canvasFillBounds
    const paintDataUrl = paintForBounds(bounds)
    if (!paintDataUrl) {
      setFillError('invalid')
      return
    }
    const result = createFillPatches(editor.document, {
      color,
      paintDataUrl,
      placement,
      selectionActive,
      ...(selectionSnapshot ? { selectionSnapshot, bounds } : {}),
    })
    if (!result.applied) {
      setFillError(result.reason)
      return
    }
    setFillError(null)
    setFilling(true)
    try {
      await editor.applyPatches(result.patches, t(placement === 'foreground' ? 'editor.fill.historyForeground' : 'editor.fill.historyBackground'))
    } catch {
      setFillError('invalid')
    } finally {
      setFilling(false)
    }
  }, [activeSelectionDefinition, canvasFillBounds.height, canvasFillBounds.width, draftSelectionCoverage, editor, filling, hasAnySelection, hasDocumentSelection, t])

  /**
   * 默认来源：把选区（无选区时整幅）变成可再编辑的形状图层。
   *
   * 前景/背景两种来源仍是位图填充——它们表达"把当前颜色盖上去"，
   * 而默认表达"造一块可以继续调的形状"。
   */
  /**
   * 上传图案源。
   *
   * 入口处就缩到 1024px 并压到 512KB 以内——图案会作为 dataURL 写进文档，
   * 不缩放的话一张手机照片就能把工程文件撑到几十 MB。
   */
  const handlePatternUpload = useCallback(async (file?: File): Promise<void> => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setFillError('invalid')
      return
    }
    try {
      const source = await loadPatternSource(file)
      setFillPattern(source)
      setFillError(null)
    } catch {
      setFillError('invalid')
    }
  }, [])

  const handleShapeFill = useCallback(async (): Promise<void> => {
    if (filling) return
    const target = await resolveFillTarget(editor)
    if (!target.ok) {
      setFillError(target.reason)
      return
    }
    const color = fillForeground
    // 有上传图案就用它；没有则退回内置斜纹。
    const patternAssetId = patternSource ? UPLOADED_PATTERN_ASSET_ID : undefined
    const paint = shapeKind === 'gradient'
      ? gradientPaint(color)
      : shapeKind === 'radial'
        ? radialPaint(color)
        : shapeKind === 'pattern' ? patternPaint(color, patternAssetId) : solidPaint(color)
    const result = createShapeFillPatches(editor.document, {
      bounds: target.bounds,
      paint,
      ...(target.selectionSnapshot ? { selectionSnapshot: target.selectionSnapshot } : {}),
      ...(target.rectOnly ? { rectSelection: true } : {}),
      ...(target.contour ? { contour: target.contour } : {}),
      name: t('editor.fill.shapeName'),
      placement: 'foreground',
      ...(shapeKind === 'pattern'
        ? {
            patternDataUrl: patternSource?.dataUrl ?? createStripePatternDataUrl(color) ?? undefined,
            ...(patternSource ? { patternSize: { width: patternSource.width, height: patternSource.height } } : {}),
          }
        : {}),
    })
    setFillError(null)
    setFilling(true)
    try {
      await editor.applyPatches(result.patches, t('editor.fill.historyForeground'))
    } catch {
      setFillError('invalid')
    } finally {
      setFilling(false)
    }
  }, [editor, fillForeground, filling, patternSource, shapeKind, t])

  const handleFill = useCallback(async (placement: 'foreground' | 'background'): Promise<void> => {
    if (filling) return
    const color = fillKind === 'solid'
      ? (placement === 'foreground' ? fillForeground : fillBackground)
      : (gradientStops[0]?.color ?? '#ffffff')
    if (fillKind !== 'solid' && !gradientError.ok) {
      setFillError('invalid')
      return
    }
    await applyFill(placement, (bounds) => fillKind === 'solid'
      ? createSolidColorDataUrl(color, bounds.width, bounds.height)
      : createGradientFillDataUrl({
          kind: fillKind,
          width: bounds.width,
          height: bounds.height,
          stops: gradientStops,
          angle: fillGradientAngle,
          center: { x: fillCenterX, y: fillCenterY },
          radius: fillRadius,
        }), color)
  }, [applyFill, fillBackground, fillCenterX, fillCenterY, fillForeground, fillGradientAngle, fillKind, fillRadius, filling, gradientError.ok, gradientStops])

  /**
   * 形状模式下的渐变拖拽：拖出的线段直接决定方向/圆心与半径。
   *
   * 与位图路径共用 `canvasforge:gradient-drag` 事件，但落点是形状图层——
   * 这样"拖一下"在两种来源下都是同一个手势，只是产物不同。
   */
  const applyShapeGradientDrag = useCallback(async (request: GradientDragRequest): Promise<void> => {
    const target = await resolveFillTarget(editor)
    if (!target.ok) {
      setFillError(target.reason)
      return
    }
    const points: DragPoints = { start: request.start, end: request.end }
    const paint = shapeKind === 'radial'
      ? radialPaintFromDrag(request.color, points, target.bounds)
      : linearPaintFromDrag(request.color, points)
    const result = createShapeFillPatches(editor.document, {
      bounds: target.bounds,
      paint,
      ...(target.selectionSnapshot ? { selectionSnapshot: target.selectionSnapshot } : {}),
      ...(target.rectOnly ? { rectSelection: true } : {}),
      ...(target.contour ? { contour: target.contour } : {}),
      name: t('editor.fill.shapeName'),
      placement: 'foreground',
    })
    setFillError(null)
    setFilling(true)
    try {
      await editor.applyPatches(result.patches, t('editor.fill.historyForeground'))
    } catch {
      setFillError('invalid')
    } finally {
      setFilling(false)
    }
  }, [editor, shapeKind, t])

  const applyGradientDrag = useCallback(async (request: GradientDragRequest): Promise<void> => {
    // 指针释放可能同时触发 pointerup / click；多实例共享同一把锁。
    const applyKey = `${request.kind}|${request.start.x},${request.start.y}|${request.end.x},${request.end.y}`
    if (!tryBeginGradientDragApply(applyKey)) return
    try {
      if (fillSource === 'default') {
      await applyShapeGradientDrag(request)
      return
    }
      await applyFill(request.placement, (bounds) => createGradientFillDataUrlFromPoints({
        kind: request.kind,
        width: bounds.width,
        height: bounds.height,
        stops: request.stops,
        start: { x: request.start.x - bounds.x, y: request.start.y - bounds.y },
        end: { x: request.end.x - bounds.x, y: request.end.y - bounds.y },
      }), request.color)
    } finally {
      endGradientDragApply()
    }
  }, [applyFill, applyShapeGradientDrag, fillSource])

  useEffect(() => {
    const onGradientDrag = (event: Event): void => {
      const detail = (event as CustomEvent<GradientDragRequest>).detail
      if (detail) void applyGradientDrag(detail)
    }
    window.addEventListener('canvasforge:gradient-drag', onGradientDrag)
    return () => window.removeEventListener('canvasforge:gradient-drag', onGradientDrag)
  }, [applyGradientDrag])

  const toggleGradientDrag = useCallback((): void => {
    if (gradientArm) {
      setGradientDragArm(null)
      return
    }
    if (fillKind === 'solid') return
    if (!gradientError.ok) {
      setFillError('invalid')
      return
    }
    setGradientDragArm({
      kind: fillKind,
      stops: gradientStops,
      placement: fillDragPlacement,
      color: gradientStops[0]?.color ?? '#ffffff',
    })
  }, [fillDragPlacement, fillKind, gradientArm, gradientError.ok, gradientStops])

  return (
    <div
      className="canvasforge-context-options"
      data-canvasforge-region="context-options"
      role="toolbar"
      aria-label={t('editor.contextOptions.label')}
    >
      <div className="canvasforge-undo-redo">
        <button
          type="button"
          aria-label={t('editor.action.undo')}
          data-canvasforge-action="undo"
          disabled={!editor.history.canUndo}
          onClick={editor.undo}
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          aria-label={t('editor.action.redo')}
          data-canvasforge-action="redo"
          disabled={!editor.history.canRedo}
          onClick={editor.redo}
        >
          <RedoIcon />
        </button>
      </div>
      {editor.activeToolId === FILL_TOOL_ID && (
        <div className="canvasforge-fill-wrap" data-canvasforge-region="fill-wrap">
          <button
            type="button"
            data-canvasforge-fill-toggle
            aria-expanded={fillPanelOpen}
            title={t(fillPanelOpen ? 'tool.canvasforge.builtin.fill.collapse' : 'tool.canvasforge.builtin.fill.expand')}
            onClick={() => setFillPanelOpen((open) => !open)}
          >
            {t('editor.fill.label')}
          </button>
          {fillPanelOpen && (
          <div className="canvasforge-fill-field" data-canvasforge-region="fill-controls">
            {/*
              * 来源：默认 / 前景 / 背景。
              *
              * 「默认」把选区变成形状图层，「前景/背景」沿用位图填充。
              * 三种来源是同一个问题的三个答案，所以用 segment 并列，
              * 而不是给默认再开一个独立入口。
              */}
            <div className="canvasforge-segment" role="radiogroup" aria-label={t('editor.fill.source')} data-canvasforge-fill-source-group>
              {([
                ['default', 'sourceDefault'],
                ['foreground', 'sourceForeground'],
                ['background', 'sourceBackground'],
              ] as const).map(([value, key]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={fillSource === value}
                  data-active={fillSource === value}
                  data-canvasforge-fill-source={value}
                  onClick={() => setFillSource(value)}
                >
                  {t(`editor.fill.${key}`)}
                </button>
              ))}
            </div>
            {fillSource === 'default' ? (
              <>
                {/* 类型：纯色 / 渐变 / 花纹，对应 Paint 的三种变体。 */}
                <div className="canvasforge-segment" role="radiogroup" aria-label={t('editor.fill.kind')} data-canvasforge-fill-shape-kind>
                  {([
                    ['solid', 'kindSolid'],
                    ['gradient', 'kindLinear'],
                    ['radial', 'kindRadial'],
                    ['pattern', 'kindPattern'],
                  ] as const).map(([value, key]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={shapeKind === value}
                      data-active={shapeKind === value}
                      data-canvasforge-fill-kind={value}
                      onClick={() => setFillKindShared(value)}
                    >
                      {t(`editor.fill.${key}`)}
                    </button>
                  ))}
                </div>
                <input
                  type="color"
                  aria-label={t('editor.fill.foreground')}
                  data-canvasforge-fill-color="foreground"
                  value={fillForeground}
                  onChange={(event) => setFillForeground(event.target.value)}
                />
                {/* 花纹类型才需要图案源；上传后自动缩放到 1024px、压到 512KB 内。 */}
                {shapeKind === 'pattern' && (
                  <label className="canvasforge-pattern-upload" data-canvasforge-fill-pattern-upload>
                    {patternSource
                      ? <img src={patternSource.dataUrl} alt="" className="canvasforge-pattern-thumb" data-canvasforge-fill-pattern-thumb />
                      : <span className="canvasforge-pattern-thumb canvasforge-pattern-thumb-empty" aria-hidden="true" />}
                    <span>{t('editor.fill.patternUpload')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(event) => {
                        void handlePatternUpload(event.target.files?.[0])
                        event.target.value = ''
                      }}
                    />
                  </label>
                )}
                <button
                  type="button"
                  data-canvasforge-fill-action="apply"
                  disabled={filling}
                  onClick={() => { void handleShapeFill() }}
                >
                  {t('editor.fill.applyShape')}
                </button>
                <span className="canvasforge-context-options-text" data-canvasforge-fill-hint={hasAnySelection ? 'selection' : 'canvas'}>
                  {t(hasAnySelection ? 'editor.fill.hintSelectionShort' : 'editor.fill.hintCanvasShort')}
                </span>
              </>
            ) : (
            <>
            <span>{t('editor.fill.label')}</span>
            <select
              aria-label={t('editor.fill.kind')}
              data-canvasforge-fill-kind
              style={{ width: 80 }}
              value={fillKind}
              onChange={(event) => setFillKind(event.target.value as 'solid' | GradientKind)}
            >
              <option value="solid">{t('editor.fill.kindSolid')}</option>
              <option value="linear">{t('editor.fill.kindLinear')}</option>
              <option value="radial">{t('editor.fill.kindRadial')}</option>
            </select>
            {fillKind === 'solid' ? (
              <>
                <input
                  type="color"
                  aria-label={t('editor.fill.foreground')}
                  title={t('editor.fill.foreground')}
                  data-canvasforge-fill-color="foreground"
                  value={fillForeground}
                  onChange={(event) => setFillForeground(event.target.value)}
                />
                <span data-canvasforge-fill-preview="solid" aria-hidden="true" style={{ display: 'inline-block', width: 24, height: 22, background: fillForeground, border: '1px solid var(--canvasforge-border, #555)' }} />
                <button type="button" data-canvasforge-fill-action="foreground" disabled={filling} title={hasAnySelection ? t('editor.fill.foreground') : t('editor.fill.wholeCanvas')} onClick={() => { void handleFill('foreground') }}>{t('editor.fill.foreground')}</button>
                <input
                  type="color"
                  aria-label={t('editor.fill.background')}
                  title={t('editor.fill.background')}
                  data-canvasforge-fill-color="background"
                  value={fillBackground}
                  onChange={(event) => setFillBackground(event.target.value)}
                />
                <button type="button" data-canvasforge-fill-action="background" disabled={filling} title={hasAnySelection ? t('editor.fill.background') : t('editor.fill.wholeCanvas')} onClick={() => { void handleFill('background') }}>{t('editor.fill.background')}</button>
              </>
            ) : (
              <>
                <input
                  type="color"
                  aria-label={t('editor.fill.start')}
                  title={t('editor.fill.start')}
                  data-canvasforge-fill-color="start"
                  value={gradientStops[0]?.color ?? '#ffffff'}
                  onChange={(event) => setGradientEndpoint('start', event.target.value)}
                />
                <input
                  type="color"
                  aria-label={t('editor.fill.end')}
                  title={t('editor.fill.end')}
                  data-canvasforge-fill-color="end"
                  value={gradientStops[gradientStops.length - 1]?.color ?? '#000000'}
                  onChange={(event) => setGradientEndpoint('end', event.target.value)}
                />
                <span
                  data-canvasforge-fill-preview={fillKind}
                  aria-hidden="true"
                  style={{
                    display: 'inline-block',
                    width: 44,
                    height: 22,
                    border: '1px solid var(--canvasforge-border, #555)',
                    background: gradientPreviewCss({
                      kind: fillKind,
                      stops: gradientStops,
                      angle: fillGradientAngle,
                      center: { x: fillCenterX, y: fillCenterY },
                      radius: fillRadius,
                    }),
                  }}
                />
                <button
                  type="button"
                  data-canvasforge-fill-settings
                  aria-expanded={fillSettingsOpen}
                  onClick={() => setFillSettingsOpen((open) => !open)}
                >
                  {t('editor.fill.settings')}
                </button>
                <button
                  type="button"
                  data-canvasforge-fill-drag-placement={fillDragPlacement}
                  title={fillDragPlacement === 'foreground' ? t('editor.fill.foreground') : t('editor.fill.background')}
                  aria-label={t('editor.fill.dragPlacement')}
                  onClick={() => setFillDragPlacement(fillDragPlacement === 'foreground' ? 'background' : 'foreground')}
                >
                  {fillDragPlacement === 'foreground' ? 'FG' : 'BG'}
                </button>
                <button
                  type="button"
                  data-canvasforge-fill-drag
                  data-canvasforge-fill-drag-armed={gradientArm ? 'true' : 'false'}
                  aria-pressed={Boolean(gradientArm)}
                  disabled={filling}
                  onClick={toggleGradientDrag}
                >
                  {gradientArm ? t('editor.fill.dragCancel') : t('editor.fill.dragStart')}
                </button>
                <button type="button" data-canvasforge-fill-action="foreground" disabled={filling} title={hasAnySelection ? t('editor.fill.fillToSelection') : t('editor.fill.wholeCanvas')} onClick={() => { void handleFill('foreground') }}>{t('editor.fill.foreground')}</button>
                <button type="button" data-canvasforge-fill-action="background" disabled={filling} title={hasAnySelection ? t('editor.fill.fillToSelection') : t('editor.fill.wholeCanvas')} onClick={() => { void handleFill('background') }}>{t('editor.fill.background')}</button>
              </>
            )}
            <span
              className="canvasforge-context-options-text"
              data-canvasforge-fill-hint={gradientArm ? 'drag' : hasAnySelection ? 'selection' : 'canvas'}
              title={t(gradientArm ? 'editor.fill.dragHint' : hasAnySelection ? 'editor.fill.fillToSelection' : 'editor.fill.wholeCanvas')}
            >
              {gradientArm ? t('editor.fill.hintDragShort') : hasAnySelection ? t('editor.fill.hintSelectionShort') : t('editor.fill.hintCanvasShort')}
            </span>
            {fillError && (
              <span className="canvasforge-context-options-text" role="alert" data-canvasforge-fill-error={fillError}>
                {t(fillError === 'no-selection-asset' ? 'editor.fill.error.selection' : fillError === 'empty-selection' ? 'editor.fill.error.emptySelection' : 'editor.fill.error.invalid')}
              </span>
            )}
            {fillKind !== 'solid' && fillSettingsOpen && (
              <div className="canvasforge-fill-settings-panel" data-canvasforge-fill-settings-panel>
                <div className="canvasforge-fill-settings-heading">
                  <strong>{t('editor.fill.stops')}</strong>
                  <button type="button" data-canvasforge-fill-stop-add disabled={gradientStops.length >= 4} onClick={addStop}>{t('editor.fill.addStop')}</button>
                </div>
                {gradientStops.map((stop, index) => (
                  <div className="canvasforge-fill-stop-row" key={index} data-canvasforge-fill-stop data-stop-index={index}>
                    <input
                      type="color"
                      aria-label={t('editor.fill.stopColor', { index: index + 1 })}
                      data-canvasforge-fill-stop-color
                      value={stop.color}
                      onChange={(event) => updateStop(index, { color: event.target.value })}
                    />
                    <input
                      type="number"
                      aria-label={t('editor.fill.stopOffset', { index: index + 1 })}
                      data-canvasforge-fill-stop-offset
                      min={0}
                      max={1}
                      step={0.01}
                      value={stop.offset}
                      onChange={(event) => updateStop(index, { offset: Number(event.target.value) })}
                    />
                    <button type="button" data-canvasforge-fill-stop-remove disabled={gradientStops.length <= 2} onClick={() => removeStop(index)}>{t('editor.fill.removeStop')}</button>
                  </div>
                ))}
                {fillKind === 'linear' ? (
                  <label className="canvasforge-fill-settings-field">
                    <span>{t('editor.fill.angle')}</span>
                    <input type="number" aria-label={t('editor.fill.angle')} data-canvasforge-fill-angle min={0} max={360} step={1} value={fillGradientAngle} onChange={(event) => setFillGradientAngle(Number(event.target.value))} />
                  </label>
                ) : (
                  <>
                    <label className="canvasforge-fill-settings-field">
                      <span>{t('editor.fill.centerX')}</span>
                      <input type="number" aria-label={t('editor.fill.centerX')} data-canvasforge-fill-center-x min={0} max={1} step={0.01} value={fillCenterX} onChange={(event) => setFillCenterX(Number(event.target.value))} />
                    </label>
                    <label className="canvasforge-fill-settings-field">
                      <span>{t('editor.fill.centerY')}</span>
                      <input type="number" aria-label={t('editor.fill.centerY')} data-canvasforge-fill-center-y min={0} max={1} step={0.01} value={fillCenterY} onChange={(event) => setFillCenterY(Number(event.target.value))} />
                    </label>
                    <label className="canvasforge-fill-settings-field">
                      <span>{t('editor.fill.radius')}</span>
                      <input type="number" aria-label={t('editor.fill.radius')} data-canvasforge-fill-radius min={0.05} max={1.5} step={0.05} value={fillRadius} onChange={(event) => setFillRadius(Number(event.target.value))} />
                    </label>
                  </>
                )}
                {!gradientError.ok && (
                  <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-fill-settings-error={gradientError.reason}>
                    {t(`editor.fill.stopError.${gradientError.reason}`)}
                  </p>
                )}
              </div>
            )}
            </>
            )}
          </div>
          )}
        </div>
      )}
      <label className="canvasforge-backdrop-field">
        <span>{t('editor.background.label')}</span>
        <select
          aria-label={t('editor.background.label')}
          data-canvasforge-backdrop
          value={editor.backgroundPreview}
          onChange={(event) => {
            const mode = event.target.value as typeof editor.backgroundPreview
            if (mode === 'custom-color') editor.setBackgroundPreview(mode, { color: editor.backgroundPreviewOptions?.color ?? '#ffffff' })
            else if (mode === 'custom-image') editor.setBackgroundPreview(mode, editor.backgroundPreviewOptions)
            else editor.setBackgroundPreview(mode)
          }}
        >
          {BACKGROUND_PREVIEW_MODES.map((mode) => (
            <option key={mode} value={mode}>{t(`editor.background.${mode}`)}</option>
          ))}
        </select>
        {editor.backgroundPreview === 'custom-color' && (
          <input
            type="color"
            aria-label={t('editor.background.color')}
            data-canvasforge-backdrop-color
            value={editor.backgroundPreviewOptions?.color ?? '#ffffff'}
            onChange={(event) => editor.setBackgroundPreview('custom-color', { ...editor.backgroundPreviewOptions, color: event.target.value })}
          />
        )}
        {editor.backgroundPreview === 'custom-image' && (
          <input
            type="file"
            accept="image/*"
            aria-label={t('editor.background.image')}
            data-canvasforge-backdrop-image
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              void readImagePreviewUrl(file).then((dataUrl) => {
                setPreviewBackgroundError(false)
                editor.setBackgroundPreview('custom-image', { ...editor.backgroundPreviewOptions, imageDataUrl: dataUrl })
              }).catch(() => setPreviewBackgroundError(true))
            }}
          />
        )}
        {previewBackgroundError && <span role="alert" data-canvasforge-backdrop-error>{t('editor.background.imageError')}</span>}
      </label>
      {showExportControls !== false && (
        <>
        <div className="canvasforge-export-png">
        <label className="canvasforge-export-format">
          <span>{t('editor.export.formatLabel')}</span>
          <select
            aria-label={t('editor.export.formatLabel')}
            data-canvasforge-export-format
            value={exportFormat}
            onChange={(event) => setExportFormat(event.target.value as ExportFormat)}
          >
            <option value="image/png">PNG</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/webp">WebP</option>
          </select>
        </label>
        {exportFormat !== 'image/png' && (
          <label className="canvasforge-export-quality">
            <span>{t('editor.export.qualityLabel')}</span>
            <input
              type="range"
              min={1}
              max={100}
              aria-label={t('editor.export.qualityLabel')}
              data-canvasforge-export-quality
              value={exportQuality}
              onChange={(event) => setExportQuality(Number(event.target.value))}
            />
            <output>{exportQuality}</output>
          </label>
        )}
        <label className="canvasforge-export-background">
          <span>{t('editor.export.backgroundLabel')}</span>
          <select
            aria-label={t('editor.export.backgroundLabel')}
            data-canvasforge-export-background
            value={exportBackgroundKind}
            onChange={(event) => setExportBackgroundKind(event.target.value as typeof exportBackgroundKind)}
          >
            <option value="document">{t('editor.export.background.document')}</option>
            <option value="transparent">{t('editor.export.background.transparent')}</option>
            <option value="custom-color">{t('editor.export.background.customColor')}</option>
            <option value="custom-image">{t('editor.export.background.customImage')}</option>
          </select>
          {exportBackgroundKind === 'custom-color' && (
            <input
              type="color"
              aria-label={t('editor.export.background.color')}
              data-canvasforge-export-background-color
              value={exportCustomColor}
              onChange={(event) => setExportCustomColor(event.target.value)}
            />
          )}
          {exportBackgroundKind === 'custom-image' && (
            <input
              type="file"
              accept="image/*"
              aria-label={t('editor.export.background.image')}
              data-canvasforge-export-background-image
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (!file) { setExportCustomImage(undefined); return }
                void decodeBackgroundImageFile(file).then(setExportCustomImage).catch(() => setExportCustomImage(undefined))
              }}
            />
          )}
        </label>
          <button
            type="button"
            aria-label={t('editor.action.exportPng')}
            data-canvasforge-action="export-png"
            data-canvasforge-export-state={exporting ? 'busy' : canExport ? 'idle' : 'unavailable'}
            aria-busy={exporting}
            disabled={!canExport || exporting}
            title={canExport ? t('editor.action.exportPng') : t('editor.export.processorRequired')}
            onClick={() => { void handleExportPng() }}
          >
            {exporting ? t('editor.export.busy') : t('editor.action.exportPng')}
          </button>
          <button
            type="button"
            aria-label={t('editor.action.exportGif')}
            data-canvasforge-action="export-gif"
            data-canvasforge-export-state={exportingGif ? 'busy' : canExportGif ? 'idle' : 'unavailable'}
            aria-busy={exportingGif}
            disabled={!canExportGif || exportingGif}
            title={canExportGif ? t('editor.action.exportGif') : t('editor.export.processorRequired')}
            onClick={() => { void handleExportGif() }}
          >
            {exportingGif ? t('editor.export.busy') : t('editor.action.exportGif')}
          </button>
          {preview && (
            <ExportPreviewDialog
              bytes={preview.bytes}
              mimeType={preview.mimeType}
              width={preview.width}
              height={preview.height}
              {...(preview.fontNote ? { fontNote: preview.fontNote } : {})}
              busy={exporting}
              onConfirm={handleConfirmPreview}
              onCancel={() => setPreview(null)}
            />
          )}
          {!canExport && (
            <span className="canvasforge-context-options-text" role="status" data-canvasforge-export-hint>
              {t('editor.export.processorRequired')}
            </span>
          )}
          {exportError && (
            <span
              className="canvasforge-context-options-text"
              role="alert"
              data-canvasforge-export-error={exportError.code}
              title={exportError.detail}
            >
              {t(`editor.export.error.${exportError.code}`)}
            </span>
          )}
        </div>
        </>
      )}
      <div
        className="canvasforge-context-options-scroll"
        ref={scrollAreaRef}
        onPointerEnter={() => setActive(true)}
        onPointerLeave={() => { if (!dragRef.current) showTemporarily(260) }}
      >
        <div className="canvasforge-context-options-content" ref={contentRef}>
          {/*
            TEX-01 / WRP：入口失败时会话仍是 idle，只留下一个 noticeKey——没有这一行，
            用户点完菜单只看到"没反应"。
          */}
          {/*
            提示与正文**并列**渲染，不是二选一：另一侧正开着草稿时（例如变形草稿期间贴图入口失败）
            也要把原因说出来，否则那条路径又退回"点了没反应"。提示由 provider 在 8 秒后自动清掉，
            不会再永久占住参数栏。
          */}
          {isSessionIdle(editor.warpSession.status) && editor.warpSession.noticeKey ? (
            <span className="canvasforge-selection-options-error" role="alert" data-canvasforge-warp-entry-error>
              {t(editor.warpSession.noticeKey)}
            </span>
          ) : null}
          {isSessionIdle(editor.textureSession.status) && editor.textureSession.noticeKey ? (
            <span className="canvasforge-selection-options-error" role="alert" data-canvasforge-texture-entry-error>
              {t(editor.textureSession.noticeKey)}
            </span>
          ) : null}
          {renderSessionContent()}
        </div>
        {thumb && (
          <div
            className={`canvasforge-context-options-scrollbar${active || dragging ? ' is-visible' : ''}${dragging ? ' is-dragging' : ''}`}
            data-canvasforge-region="context-options-scrollbar"
            data-canvasforge-scrollbar-active={active || dragging ? 'true' : 'false'}
            role="scrollbar"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((thumb.left / Math.max(1, (contentRef.current?.clientWidth ?? 1) - thumb.width)) * 100)}
            onPointerDown={beginThumbDrag}
          >
            <span style={{ left: `${thumb.left}px`, width: `${thumb.width}px` }} />
          </div>
        )}
      </div>
      {/*
        图层快速属性：和左边的**工具参数**不是一回事。
        加一道分隔并推到右端，读起来才是"当前图层"而不是"上一个工具没收拾干净"。
      */}
      {editor.activeToolId === 'canvasforge.placeholder.pointer' && (
        <div className="canvasforge-context-options-layer-group" data-canvasforge-region="layer-quick-properties">
          <QuickProperties />
        </div>
      )}
    </div>
  )
}


async function decodeBackgroundImageFile(file: Blob): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Unable to decode export background image')
  context.drawImage(bitmap, 0, 0)
  const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height)
  bitmap.close?.()
  return { width: pixels.width, height: pixels.height, data: new Uint8ClampedArray(pixels.data) }
}


async function readImagePreviewUrl(file: Blob): Promise<string> {
  await createImageBitmap(file).then((bitmap) => bitmap.close?.())
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
