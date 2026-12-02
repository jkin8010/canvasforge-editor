import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { resolveDocumentAssetUrl } from '../../../core/assets/local-assets.js'
import { AssetResolver } from '../../../core/assets/asset-resolver.js'
import { MaskFilterBar } from './mask-filter-bar.js'
import { updateMagicBrush } from './magic-brush-state.js'
import { BrushHostContext } from './magic-brush-host.js'
import { MagicBrushBar, type EdgeDecontaminateSettings } from './magic-brush-bar.js'
import { createMagicBrushToolPlugin, EDGE_REFINE_TOOL_ID, MAGIC_BRUSH_TOOL_ID } from './magic-brush-tool.js'

/** Mask Editor 子工作区也需要魔法笔刷/边缘精修工具入口。 */
const MASK_EDITOR_PLUGINS = [createMagicBrushToolPlugin()]
import { createDecontaminateEdgeResultPatches } from './edge-decontaminate.js'

import type { EditorDocument } from '../../../core/index.js'
import type { ProcessorSource } from '../../../processor/index.js'
import { MaskLivePreview } from './mask-live-preview.js'
import { captureMaskPreviewBackdrop } from './mask-preview-backdrop.js'
import { TexturePicker } from '../../texture/texture-picker.js'
import { BUILTIN_TEXTURE_ASSET_ID, ensureBuiltinTextureAsset } from '../../texture/builtin-texture.js'
import { mimeTypeFromDataUrl, readImageFileSizeFromDataUrl } from '../../texture/texture-asset-picker.js'
import {
  HistoryScopeManager,
  assertScopedJobCurrent,
  beginScopedJob,
  createRenameLayerPatches,
  createReorderLayerPatches,
  createMoveLayerIntoGroupPatches,
  isAbortError,
  isScopedJobCurrent,
  type EditorLayer,
} from '../../../core/index.js'
import type { PanelDefinition, PanelProps } from '../types.js'
import type { EditorDiagnostic } from '../../types.js'
import { resolveClippingBase } from '../../../core/layers/clipping.js'
import { createClippingPatches, createUnclipPatches } from '../../clipping/clipping-patches.js'
import { useEditor, type EditorContextValue } from '../../editor/editor-context.js'
import { activateEditorKeyboardScopeForElement } from '../../editor/editor-keyboard-scope.js'
import { LayerActionsMenu } from './layer-actions-menu.js'
import type { LayerActionsMenuConfig } from './layer-actions-menu.js'
import { EditorWorkspace } from '../../workspace/editor-workspace.js'
import { MemoryLayoutStorage } from '../../layout/memory-layout-storage.js'
import type { EditorEngine } from '../../../engine/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import type { AssetResult, ImageProcessor } from '../../../processor/index.js'
import { createProcessorDocumentAsset } from '../../../processor/index.js'
import { useI18n } from '../../../i18n/index.js'
import { ProcessorBoundaryError } from '../../../processor/error-codes.js'
import { ProcessorErrorContent, processorErrorNotice, type ProcessorErrorNoticeState } from '../../components/processor-error-notice.js'

const LAYERS_PANEL_ID = 'canvasforge.builtin.layers'

interface LayerNode {
  layer: EditorLayer
  depth: number
  hasChildren: boolean
}

interface MaskEditorTargetSnapshot {
  documentId: string
  layerId: string
  sourceAssetId: string
  maskState: string
}

interface MaskEditorSessionSnapshot {
  id: number
  target: MaskEditorTargetSnapshot
  /** 活动 HistoryScope id；子会话关闭后置为 null，使所有迟到结果失效。 */
  scopeId: string | null
}

function svgPaint(layer: Extract<EditorLayer, { type: 'shape' }>, kind: 'fill' | 'stroke'): string {
  const paint = kind === 'fill' ? layer.fill : layer.stroke
  return paint?.kind === 'solid' ? paint.color : 'transparent'
}

function ShapeThumbnail({ layer }: { layer: Extract<EditorLayer, { type: 'shape' }> }): React.ReactNode {
  const strokeWidth = layer.strokeWidth ?? 0
  const scaledStrokeWidth = strokeWidth > 0
    ? Math.min(6, Math.max(0.75, strokeWidth / Math.max(layer.size.width, layer.size.height) * 32))
    : 0
  const common = {
    fill: svgPaint(layer, 'fill'),
    stroke: svgPaint(layer, 'stroke'),
    strokeWidth: scaledStrokeWidth,
    vectorEffect: 'non-scaling-stroke' as const,
  }
  return (
    <svg className="canvasforge-layer-thumbnail-svg" viewBox="0 0 32 24" aria-hidden="true">
      {layer.shape === 'ellipse' ? (
        <ellipse cx="16" cy="12" rx="11" ry="8" {...common} />
      ) : (
        <rect x="5" y="3" width="22" height="18" rx={layer.radius ? 3 : 0} {...common} />
      )}
    </svg>
  )
}

function assetSource(document: EditorDocument, assetId?: string): string | undefined {
  if (!assetId) return undefined
  const asset = document.assets[assetId]
  return resolveDocumentAssetUrl(asset)
}

function LayerThumbnail({ layer, document }: { layer: EditorLayer; document: EditorDocument }): React.ReactNode {
  let content: React.ReactNode
  if (layer.type === 'image') {
    const source = assetSource(document, layer.assetId)
    content = source ? <img className="canvasforge-layer-thumbnail-image" src={source} alt="" /> : <span className="canvasforge-layer-thumbnail-empty" />
  } else if (layer.type === 'shape') {
    content = <ShapeThumbnail layer={layer} />
  } else if (layer.type === 'text') {
    const fill = layer.fill.kind === 'solid' ? layer.fill.color : 'currentColor'
    content = <svg className="canvasforge-layer-thumbnail-svg" viewBox="0 0 32 24" aria-hidden="true"><text x="16" y="18" textAnchor="middle" fill={fill} fontSize="18" fontWeight="600">T</text></svg>
  } else if (layer.type === 'group') {
    content = <svg className="canvasforge-layer-thumbnail-svg" viewBox="0 0 32 24" aria-hidden="true"><path d="M7 7h14v11H7zM11 4h14v11" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
  } else {
    content = <span className="canvasforge-layer-thumbnail-empty" />
  }
  return content
}

function MaskThumbnail({ layer, document }: { layer: EditorLayer; document: EditorDocument }): React.ReactNode {
  const { t } = useI18n()
  const source = assetSource(document, layer.mask?.assetId)
  if (!source) return <span className="canvasforge-layer-mask-thumbnail-empty">M</span>
  return (
    <span className="canvasforge-layer-mask-thumbnail" data-mask-enabled={layer.mask?.enabled !== false}>
      <img src={source} alt={t('panel.canvasforge.builtin.layers.maskPreviewAlt')} title={t('panel.canvasforge.builtin.layers.maskPreviewTitle')} />
    </span>
  )
}


/**
 * MATTING-AI-01：Mask Editor 目标图层的**原图**（图层资产像素，不是 mask 画布）。
 * AI 自动抠图与魔法笔刷都以它为 source；宽度优先取资产尺寸，回退到子文档/图层尺寸。
 */
async function resolveMaskEditorLayerSource(
  document: EditorDocument,
  layer: Extract<EditorLayer, { type: 'image' }>,
  fallbackWidth: number,
  fallbackHeight: number,
): Promise<ProcessorSource | undefined> {
  const asset = document.assets[layer.assetId]
  if (!asset) return undefined
  try {
    const resolved = await new AssetResolver().resolve(asset)
    return {
      assetId: asset.id,
      blob: resolved.blob,
      width: asset.width ?? fallbackWidth ?? layer.size.width,
      height: asset.height ?? fallbackHeight ?? layer.size.height,
      mimeType: asset.mimeType,
    }
  } catch {
    return undefined
  }
}

function flattenLayerTree(document: EditorDocument, collapsedGroups: ReadonlySet<string>): LayerNode[] {
  const nodes: LayerNode[] = []

  function visit(layerId: string, depth: number): void {
    const layer = document.layers[layerId]
    if (!layer) return
    const hasChildren = layer.type === 'group' && layer.childIds.length > 0
    nodes.push({ layer, depth, hasChildren })
    if (hasChildren && !collapsedGroups.has(layer.id)) {
      for (const childId of layer.childIds) {
        visit(childId, depth + 1)
      }
    }
  }

  for (const rootId of document.rootLayerIds) {
    visit(rootId, 0)
  }

  return nodes
}


/**
 * 把 RgbaImage 转成可直接 `drawImage` 的 HTMLImageElement。
 *
 * 放在模块作用域：组件内的 `document` 变量（EditorDocument）会遮蔽全局 `document`，
 * 在组件里写 `document.createElement` 会解析到文档对象上。
 */
async function rgbaImageToHtmlImage(
  image: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray },
): Promise<{ element: HTMLImageElement; url: string }> {
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D context unavailable for mask preview backdrop')
  // 复制一份独立的 Uint8ClampedArray，避免 ImageData 构造器对 buffer 类型的要求。
  const pixels = new Uint8ClampedArray(image.data)
  context.putImageData(new ImageData(pixels, image.width, image.height), 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Failed to encode mask preview backdrop')
  const url = URL.createObjectURL(blob)
  const element = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to load mask preview backdrop'))
    img.src = url
  })
  return { element, url }
}


function LayersPanelInternal(_: PanelProps): React.ReactNode {
  const { t, locale } = useI18n()
  /** 右键菜单裁剪配置；未配置时为 `undefined`（保持全部项）。 */
  const menuConfig = useContext(LayerActionsMenuConfigContext)
  const editor = useEditor()
  // TEX-01：纹理选择器状态在 provider 层（画布右键也用同一入口）。
  const { openTexturePicker, closeTexturePicker, applyTexturePickerSelection, texturePickerOpen } = editor
  const { document, selection, setSelection, applyPatches, editTarget, setEditTarget, getCurrentDocument, beginTexture } = editor

  const selectedSet = useMemo(() => new Set(selection), [selection])
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [clipDropTargetId, setClipDropTargetId] = useState<string | null>(null)
  const [clipError, setClipError] = useState<string | null>(null)
  const [unclipDropActive, setUnclipDropActive] = useState(false)
  // 浏览器在多层/画布覆盖下可能把 drop 目标判给 canvas；用文档级兜底保证投放区可命中。
  const handledClipDropRef = useRef(false)
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; targetLayerId?: string } | null>(null)
  const [maskEditorLayerId, setMaskEditorLayerId] = useState<string | null>(null)
  const [maskEditorMode, setMaskEditorMode] = useState<'raster' | 'vector' | 'clipping'>('raster')
  const [maskEditorActiveTool, setMaskEditorActiveTool] = useState<string | null>(null)
  const [vectorMaskSourceId, setVectorMaskSourceId] = useState<string | null>(null)
  const [clippingEditor, setClippingEditor] = useState<{ baseId: string; sourceIds: readonly string[] } | null>(null)
  const [maskEditorDocument, setMaskEditorDocument] = useState<EditorDocument | null>(null)
  const [maskEditorBaseline, setMaskEditorBaseline] = useState<EditorDocument | null>(null)
  const [maskEditorApplyPatches, setMaskEditorApplyPatches] = useState<EditorContextValue['applyPatches'] | null>(null)
  const [maskEditorEngine, setMaskEditorEngine] = useState<EditorEngine | null>(null)
  const [maskLivePreviewEnabled, setMaskLivePreviewEnabled] = useState(false)
  const [maskLivePreviewSource, setMaskLivePreviewSource] = useState<ProcessorSource | undefined>()
  const [maskLivePreviewMaskUrl, setMaskLivePreviewMaskUrl] = useState<string | null>(null)
  // MASK-PREVIEW-02：文档底图（排除当前图层）。失败时为 null，预览自动退回单层行为。
  const [maskLivePreviewBackdrop, setMaskLivePreviewBackdrop] = useState<HTMLImageElement | null>(null)
  const maskLivePreviewBackdropUrlRef = useRef<string | null>(null)
  // TEX-01：纹理选择器（菜单关闭后仍需渲染，故放在面板层）。

  // 贴图目标图层自己的资产不能当纹理（会用主体贴自己），选择器里排除。
  const editTargetAssetId = useMemo(() => {
    const targetId = selection.length === 1 ? selection[0] : undefined
    const layer = targetId ? document.layers[targetId] : undefined
    return layer?.type === 'image' ? layer.assetId : undefined
  }, [document.layers, selection])
  const [maskEditorBusy, setMaskEditorBusy] = useState(false)
  const [maskEditorError, setMaskEditorError] = useState<ProcessorErrorNoticeState | null>(null)
  const [maskEditorDirty, setMaskEditorDirty] = useState(false)
  /** 未保存退出确认：用 React 层，不用浏览器原生 confirm。 */
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const [maskEditorScope, setMaskEditorScope] = useState<{ scopeId: string; sessionRevision: number } | null>(null)
  const [edgeDecontaminateSettings, setEdgeDecontaminateSettings] = useState<EdgeDecontaminateSettings>({ enabled: false, backgroundColor: '#ffffff', strength: 1 })
  const [edgeDecontaminateFailed, setEdgeDecontaminateFailed] = useState(false)
  const [edgeDecontaminateRetrying, setEdgeDecontaminateRetrying] = useState(false)
  const savedMaskAssetIdRef = useRef<string | null>(null)
  const maskEditorModalRef = useRef<HTMLDivElement | null>(null)
  const maskEditorSessionRef = useRef<MaskEditorSessionSnapshot | null>(null)
  const maskEditorSessionSequenceRef = useRef(0)
  const maskEditorScopeManagerRef = useRef<HistoryScopeManager | null>(null)
  if (!maskEditorScopeManagerRef.current) maskEditorScopeManagerRef.current = new HistoryScopeManager()
  const [maskEditorLayoutStorage] = useState(() => new MemoryLayoutStorage())
  const nodes = useMemo(() => flattenLayerTree(document, collapsedGroups), [document, collapsedGroups])
  const maskEditorLayer = maskEditorLayerId ? document.layers[maskEditorLayerId] : undefined

  /**
   * Mask Editor 内使用的 Processor 视图：所有作业都打上子会话 scope 标记。
   * 于是关闭/取消子会话时只需取消该 scope 的作业，不会误伤主工作区已启动的任务。
   */
  const maskEditorProcessor = useMemo<ImageProcessor | undefined>(() => {
    const base = editor.processor
    if (!base) return undefined
    const scopeId = maskEditorScope?.scopeId
    if (!scopeId || typeof base.forScope !== 'function') return base
    return base.forScope(scopeId)
  }, [editor.processor, maskEditorScope?.scopeId])

  /**
   * 子会话的 scope 修订。任何子文档变更（画笔、对象工具、Undo/Redo、还原）都会推进它，
   * 于是所有以旧修订开始的异步 Processor 作业在返回时都会被判为过期并丢弃结果。
   * 见 docs/04-editor-architecture/scoped-history.md §5。
   */
  const bumpMaskEditorScopeRevision = useCallback((): void => {
    const scopeId = maskEditorSessionRef.current?.scopeId
    if (!scopeId) return
    const manager = maskEditorScopeManagerRef.current
    if (!manager) return
    try {
      const sessionRevision = manager.invalidate(scopeId)
      setMaskEditorScope({ scopeId, sessionRevision })
    } catch {
      // scope 已关闭：无需再推进修订，作业本身已因 scope 关闭而失效。
    }
  }, [])

  /** 关闭子会话：取消它启动的全部 Processor 作业，并让 scope 失效以拒绝迟到结果。 */
  const releaseMaskEditorScope = useCallback((reason: string): void => {
    const scopeId = maskEditorSessionRef.current?.scopeId
    editor.processor?.cancelScope?.(scopeId ?? '', reason)
    const manager = maskEditorScopeManagerRef.current
    if (scopeId && manager) {
      try {
        manager.close(scopeId)
      } catch {
        // 已经关闭。
      }
    }
    if (maskEditorSessionRef.current) maskEditorSessionRef.current.scopeId = null
    setMaskEditorScope(null)
  }, [editor.processor])

  /** 遮罩编辑器自己的涂抹宿主 id：与主编辑器分开，互不污染。 */
  const maskBrushHost = maskEditorScope?.scopeId ?? 'mask-editor'

  /*
   * 蒙版编辑器是涂抹层唯一的宿主（魔法笔刷/边缘精修两个独立工具已移除）。
   * 打开时直接启用，关闭时关掉——之前这一步由工具的参数组件负责。
   */
  useEffect(() => {
    if (!maskEditorScope || maskEditorMode !== 'raster') return
    updateMagicBrush(maskBrushHost, { enabled: true })
    return () => updateMagicBrush(maskBrushHost, { enabled: false })
  }, [maskBrushHost, maskEditorMode, maskEditorScope])

  /** 打开 clipping 链的独立编辑窗口：base + 所有 clipped 内容一起显示、一起写回。 */
  const openClippingEditor = useCallback((layerId: string) => {
    if (document.extensionData?.['canvasforge.clippingEditor'] === true) return
    const resolution = resolveClippingBase(document, layerId)
    if (!resolution.enabled || !resolution.baseLayerId) return
    const baseId = resolution.baseLayerId
    const sourceIds = Object.values(document.layers)
      .filter((layer) => resolveClippingBase(document, layer.id).baseLayerId === baseId)
      .map((layer) => layer.id)
    const baseline = createClippingEditorDocument(document, baseId, sourceIds)
    if (!baseline) return
    const scopeId = `${document.id}:${baseId}:clipping-editor:${++maskEditorSessionSequenceRef.current}`
    const scope = maskEditorScopeManagerRef.current!.open({
      scopeId,
      kind: 'mask',
      documentId: document.id,
      targetLayerId: baseId,
      targetMaskId: `clipping:${baseId}`,
      baseRevision: baseId,
    })
    maskEditorSessionRef.current = {
      id: maskEditorSessionSequenceRef.current,
      target: snapshotMaskEditorTarget(document, document.layers[baseId] as Extract<EditorLayer, { type: 'image' }>),
      scopeId,
    }
    setMaskEditorScope({ scopeId, sessionRevision: scope.sessionRevision })
    setMaskEditorLayerId(baseId)
    setMaskEditorMode('clipping')
    setVectorMaskSourceId(null)
    setClippingEditor({ baseId, sourceIds })
    setMaskEditorBaseline(baseline)
    setMaskEditorDocument(baseline)
    setMaskEditorEngine(null)
    setMaskEditorBusy(false)
    setMaskEditorDirty(false)
    setMaskEditorError(null)
  }, [document])

  const openMaskEditor = useCallback((layerId: string) => {
    if (document.extensionData?.['canvasforge.maskEditorCanvas'] === true) return
    /*
     * 进入遮罩编辑器前，把宿主的工具切回「移动」并关掉涂抹。
     *
     * 涂抹开关是模块级的：主界面选中魔法笔刷时它被置为 true，遮罩编辑器里
     * 就算显示"移动"，点下去照样会涂抹——显示与实际行为脱节。
     * 关掉之后，这里的工具栏选什么就真正是什么。
     */
    editor.setActiveTool?.('canvasforge.builtin.move')
    const target = document.layers[layerId]
    if (target?.type !== 'image' || !target.mask) return
    // raster mask → 灰度画布编辑；vector mask（只有 sourceLayerId）→ 显示并编辑源图层。
    const mode: 'raster' | 'vector' = target.mask.assetId ? 'raster' : target.mask.sourceLayerId ? 'vector' : 'raster'
    if (mode === 'raster' && !target.mask.assetId) return
    const baseline = mode === 'vector'
      ? createVectorMaskEditorDocument(document, target)
      : createMaskEditorDocument(document, target)
    const scopeId = `${document.id}:${layerId}:mask-editor:${++maskEditorSessionSequenceRef.current}`
    const scope = maskEditorScopeManagerRef.current!.open({
      scopeId,
      kind: 'mask',
      documentId: document.id,
      targetLayerId: layerId,
      targetMaskId: target.mask.id,
      baseRevision: target.mask.revision?.id ?? target.mask.assetId ?? target.mask.sourceLayerId ?? target.mask.id,
    })
    maskEditorSessionRef.current = {
      id: maskEditorSessionSequenceRef.current,
      target: snapshotMaskEditorTarget(document, target),
      scopeId,
    }
    setMaskEditorScope({ scopeId, sessionRevision: scope.sessionRevision })
    setMaskEditorLayerId(layerId)
    setMaskEditorMode(mode)
    setVectorMaskSourceId(target.mask.sourceLayerId ?? null)
    setMaskEditorBaseline(baseline)
    setMaskEditorDocument(baseline)
    setMaskEditorEngine(null)
    setMaskEditorBusy(false)
    setMaskEditorDirty(false)
    setMaskEditorError(null)
    setEdgeDecontaminateSettings({ enabled: false, backgroundColor: '#ffffff', strength: 1 })
    setEdgeDecontaminateFailed(false)
    savedMaskAssetIdRef.current = null
  }, [document])

  useEffect(() => {
    setMaskLivePreviewEnabled(false)
    setMaskLivePreviewSource(undefined)
    setMaskLivePreviewMaskUrl(null)
  }, [maskEditorLayerId])

  const toggleMaskLivePreview = useCallback(async (): Promise<void> => {
    if (maskLivePreviewEnabled) {
      setMaskLivePreviewEnabled(false)
      // 关闭预览时释放底图 URL，避免 Blob 泄漏。
      if (maskLivePreviewBackdropUrlRef.current) URL.revokeObjectURL(maskLivePreviewBackdropUrlRef.current)
      maskLivePreviewBackdropUrlRef.current = null
      setMaskLivePreviewBackdrop(null)
      return
    }
    if (!maskEditorLayer || maskEditorLayer.type !== 'image' || !maskEditorDocument) return
    const source = await resolveMaskEditorLayerSource(
      document,
      maskEditorLayer,
      maskEditorLayer.size.width,
      maskEditorLayer.size.height,
    )
    setMaskLivePreviewSource(source)
    setMaskLivePreviewEnabled(Boolean(source))

    // MASK-PREVIEW-02：同时抓取文档底图（排除被编辑图层）。
    // 失败是允许的——底图是增强项，失败时预览自动退回单层行为，不阻塞编辑。
    const backdrop = await captureMaskPreviewBackdrop({
      document,
      excludedLayerId: maskEditorLayer.id,
    })
    if (!backdrop) {
      setMaskLivePreviewBackdrop(null)
      return
    }
    const image = await rgbaImageToHtmlImage(backdrop.image)
    if (maskLivePreviewBackdropUrlRef.current) URL.revokeObjectURL(maskLivePreviewBackdropUrlRef.current)
    maskLivePreviewBackdropUrlRef.current = image.url
    setMaskLivePreviewBackdrop(image.element)
  }, [document, maskEditorLayer, maskLivePreviewEnabled])

  /**
   * TEX-01：选定纹理后注册资产并开启贴图会话。
   *
   * 本地导入的纹理先写进文档资产（作为一笔 patch，可撤销），再开会话——
   * 这样贴图参数、纹理来源都在同一个文档里，撤销能完整回收。
   */
  const beginTextureWith = useCallback(async (selection: { assetId: string; revision: string; dataUrl?: string }): Promise<void> => {
    closeTexturePicker()
    // 内置纹理可能还没注册进文档：先确保资产存在，否则 beginTexture 会因找不到尺寸而失败。
    if (!getCurrentDocument().assets[selection.assetId]) {
      ensureBuiltinTextureAsset(getCurrentDocument() as never)
    }
    if (selection.dataUrl) {
      const current = getCurrentDocument()
      const size = await readImageFileSizeFromDataUrl(selection.dataUrl)
      await applyPatches([{
        op: Object.prototype.hasOwnProperty.call(current.assets, selection.assetId) ? 'replace' : 'add',
        path: ['assets', selection.assetId],
        value: {
          id: selection.assetId,
          kind: 'image',
          mimeType: mimeTypeFromDataUrl(selection.dataUrl),
          source: { kind: 'data', data: selection.dataUrl },
          ...(size ? { width: size.width, height: size.height } : {}),
        },
      }], 'Import texture')
    }
    beginTexture({ assetId: selection.assetId, revision: selection.revision })
  }, [applyPatches, beginTexture, getCurrentDocument])

  const closeMaskEditor = useCallback((discardChanges = false) => {
    setVectorMaskSourceId(null)
    setClippingEditor(null)
    setMaskEditorActiveTool(null)
    setMaskEditorMode('raster')
    /*
     * 未保存退出：交给 React 确认层。
     *
     * 原生 confirm 会冻结页面、样式与产品无关、且无法本地化外观；这里只负责
     * "有未保存编辑就打开确认层"，真正关闭走 performCloseMaskEditor。
     */
    if (maskEditorDirty && !discardChanges) {
      setDiscardConfirmOpen(true)
      return
    }
    releaseMaskEditorScope('Mask Editor session closed')
    // MASK-PREVIEW-02：会话结束必须释放底图，否则 Blob 会随每次开合累积。
    if (maskLivePreviewBackdropUrlRef.current) URL.revokeObjectURL(maskLivePreviewBackdropUrlRef.current)
    maskLivePreviewBackdropUrlRef.current = null
    setMaskLivePreviewBackdrop(null)
    maskEditorSessionRef.current = null
    activateEditorKeyboardScopeForElement(maskEditorModalRef.current)
    setMaskEditorLayerId(null)
    setMaskEditorDocument(null)
    setMaskEditorBaseline(null)
    setMaskEditorEngine(null)
    setMaskEditorApplyPatches(null)
    setMaskEditorDirty(false)
    setMaskEditorError(null)
    setEdgeDecontaminateFailed(false)
    setEdgeDecontaminateRetrying(false)
    savedMaskAssetIdRef.current = null
  }, [maskEditorDirty, releaseMaskEditorScope, t])

  /**
   * 会话结束的最后一道防线：组件卸载（切文档、切场景、重置 Playground）时，
   * 既取消该 scope 的在途 Processor 作业，也把 scope 关闭。仅靠取消是不够的 ——
   * 组件卸载后 `editor.getCurrentDocument()` 仍指向旧 provider 的文档，目标校验会
   * 继续通过，因此必须让 scope 本身失效，`assertScopedJobCurrent` 才会拒绝迟到结果。
   */
  useEffect(() => () => {
    const session = maskEditorSessionRef.current
    const scopeId = session?.scopeId
    if (scopeId) {
      editor.processor?.cancelScope?.(scopeId, 'Mask Editor unmounted')
      try {
        maskEditorScopeManagerRef.current?.close(scopeId)
      } catch {
        // 已经关闭。
      }
      session!.scopeId = null
    }
    maskEditorSessionRef.current = null
  }, [editor.processor])

  // 切文档（标签页）时子会话必须失效：目标文档已不是打开会话时的那个文档。
  useEffect(() => {
    if (!maskEditorSessionRef.current) return
    if (maskEditorSessionRef.current.target.documentId === document.id) return
    closeMaskEditor(true)
  }, [closeMaskEditor, document.id])

  const resetMaskEditor = useCallback(() => {
    if (!maskEditorDocument || !maskEditorBaseline || !maskEditorApplyPatches) return
    const patches = createDocumentResetPatches(maskEditorDocument, maskEditorBaseline)
    if (patches.length === 0) {
      setMaskEditorDirty(false)
      setMaskEditorError(null)
      return
    }
    void maskEditorApplyPatches(patches, 'Restore Mask Editor')
      .then(() => {
        setMaskEditorDirty(false)
        setMaskEditorError(null)
      })
      .catch((error: unknown) => {
        // 归类成稳定 code：原始英文消息只进"详情"，不再当主文案。
        setMaskEditorError(processorErrorNotice(error))
      })
  }, [maskEditorApplyPatches, maskEditorBaseline, maskEditorDocument])

  const registerMaskEditorApplyPatches = useCallback((applyPatches: EditorContextValue['applyPatches'] | null) => {
    setMaskEditorApplyPatches(() => applyPatches)
  }, [])

  /**
   * EDGE-REFINE-02 第二笔：只使用**刚保存的主文档 Mask** + 当前图层 source 调
   * decontaminateColor，写新 source asset；绝不改 Mask/Alpha。
   */
  const runEdgeDecontaminate = useCallback(async (
    session: MaskEditorSessionSnapshot,
    savedMaskAssetId: string,
    settings: EdgeDecontaminateSettings,
  ): Promise<boolean> => {
    if (!settings.enabled) return false
    const processor = maskEditorProcessor ?? editor.processor
    if (!processor?.capabilities.has('decontaminate-color')) return false
    if (maskEditorSessionRef.current !== session || !session.scopeId) return false
    const current = editor.getCurrentDocument()
    const layer = current.layers[session.target.layerId]
    if (!layer || layer.type !== 'image' || layer.assetId !== session.target.sourceAssetId || layer.mask?.assetId !== savedMaskAssetId) return false
    const maskAsset = current.assets[savedMaskAssetId]
    if (!maskAsset) return false
    const source = await resolveMaskEditorLayerSource(current, layer, layer.size.width, layer.size.height)
    if (!source) return false
    const resolvedMask = await new AssetResolver().resolve(maskAsset)
    await processor.initialize()
    if (maskEditorSessionRef.current !== session || !session.scopeId) return false
    const result = await processor.decontaminateColor({
      source,
      mask: {
        assetId: maskAsset.id,
        blob: resolvedMask.blob,
        width: maskAsset.width ?? source.width,
        height: maskAsset.height ?? source.height,
        mimeType: maskAsset.mimeType,
      },
      backgroundColor: settings.backgroundColor,
      strength: settings.strength,
    })
    if (maskEditorSessionRef.current !== session || !session.scopeId) return false
    const latest = editor.getCurrentDocument()
    const latestLayer = latest.layers[session.target.layerId]
    if (!latestLayer || latestLayer.type !== 'image' || latestLayer.assetId !== source.assetId || latestLayer.mask?.assetId !== savedMaskAssetId) return false
    const assetId = `${latestLayer.id}:edge-decontaminate:${Date.now()}`
    const asset = await createProcessorDocumentAsset(assetId, result)
    if (maskEditorSessionRef.current !== session || !session.scopeId) return false
    const currentLayer = editor.getCurrentDocument().layers[session.target.layerId]
    if (!currentLayer || currentLayer.type !== 'image' || currentLayer.assetId !== source.assetId || currentLayer.mask?.assetId !== savedMaskAssetId) return false
    await editor.applyPatches(createDecontaminateEdgeResultPatches(editor.getCurrentDocument(), latestLayer.id, assetId, asset), 'Decontaminate edge color')
    return true
  }, [editor, maskEditorProcessor])

  const saveClippingEditor = useCallback(async () => {
    if (!maskEditorDocument || !clippingEditor) return
    const patches = createClippingEditorPatches(maskEditorDocument, editor.getCurrentDocument(), clippingEditor.sourceIds)
    if (patches.length === 0) {
      setMaskEditorDirty(false)
      closeMaskEditor(true)
      return
    }
    setMaskEditorBusy(true)
    setMaskEditorError(null)
    try {
      await editor.applyPatches(patches, 'Edit clipping layers')
      setMaskEditorDirty(false)
      closeMaskEditor(true)
    } catch (error) {
      setMaskEditorError(processorErrorNotice(error))
    } finally {
      setMaskEditorBusy(false)
    }
  }, [clippingEditor, closeMaskEditor, editor, maskEditorDocument])

  /**
   * vector mask 的源图层是文档里的真实 shape/text 图层；保存时把编辑结果写回主文档，
   * 而不是像 raster 那样导出一张灰度图。
   */
  const saveVectorMaskEditor = useCallback(async () => {
    if (!maskEditorDocument || !vectorMaskSourceId || !maskEditorLayer) return
    const patches = createVectorMaskSourcePatches(maskEditorDocument, editor.getCurrentDocument(), vectorMaskSourceId)
    if (patches.length === 0) {
      setMaskEditorDirty(false)
      closeMaskEditor(true)
      return
    }
    setMaskEditorBusy(true)
    setMaskEditorError(null)
    try {
      await editor.applyPatches(patches, 'Edit vector mask source')
      setMaskEditorDirty(false)
      closeMaskEditor(true)
    } catch (error) {
      setMaskEditorError(processorErrorNotice(error))
    } finally {
      setMaskEditorBusy(false)
    }
  }, [closeMaskEditor, editor, maskEditorDocument, maskEditorLayer, vectorMaskSourceId])

  const saveMaskEditor = useCallback(async () => {
    if (!maskEditorLayer || maskEditorLayer.type !== 'image' || !maskEditorLayer.mask || !maskEditorEngine || !maskEditorDocument || !editor.processor) return
    const session = maskEditorSessionRef.current
    if (!session || !session.scopeId) return
    const processor = maskEditorProcessor ?? editor.processor
    const scopes = maskEditorScopeManagerRef.current!
    const job = beginScopedJob(scopes, session.scopeId, session.target.documentId)
    /** 目标身份校验（MASK-01）：确认主文档里被编辑的图层/Mask 没有被替换。 */
    const assertCurrentTarget = () => {
      if (maskEditorSessionRef.current !== session) {
        throw new ProcessorBoundaryError('mask-save-conflict', 'Mask Editor session changed while saving. The result was not applied.')
      }
      if (!isMaskEditorTargetCurrent(editor.getCurrentDocument(), session.target)) {
        throw new ProcessorBoundaryError('mask-save-conflict', 'Mask changed while the editor was saving. The result was not applied; reopen the Mask Editor to continue.')
      }
    }
    /**
     * 会话修订校验（本卡）：子会话期间发生 Undo/Redo、还原、新编辑，或子会话被关闭时，
     * 以旧修订开始的作业结果必须丢弃。与上面的目标校验互补，各自覆盖不同维度。
     */
    const assertCurrentScope = () => {
      assertScopedJobCurrent(scopes, job, 'Mask Editor session changed while the processor was running; the result was discarded.')
    }
    setMaskEditorBusy(true)
    setMaskEditorError(null)
    try {
      await processor.initialize()
      assertCurrentTarget()
      assertCurrentScope()
      maskEditorEngine.setSelection([])
      const rendered = await maskEditorEngine.export({ format: 'image/png' })
      assertCurrentTarget()
      assertCurrentScope()
      const grayscale = await processor.applyFilter({
        source: {
          blob: rendered,
          width: maskEditorDocument.canvas.width,
          height: maskEditorDocument.canvas.height,
          mimeType: 'image/png',
        },
        filter: 'grayscale',
        // A mask is luminance data, not transparency. Make the exported
        // grayscale canvas opaque so transparent canvas pixels become black.
        parameters: { opaqueAlpha: true },
      })
      assertCurrentTarget()
      assertCurrentScope()
      const assetId = `${maskEditorLayer.mask.assetId}:edit:${Date.now()}`
      const asset = await createProcessorDocumentAsset(assetId, grayscale)
      assertCurrentTarget()
      assertCurrentScope()
      const maskPath = ['layers', maskEditorLayer.id, 'mask'] as const
      const mask = maskEditorLayer.mask
      await editor.applyPatches([
        { op: 'add', path: ['assets', assetId], value: asset },
        { op: 'replace', path: [...maskPath, 'assetId'], value: assetId },
        { op: Object.prototype.hasOwnProperty.call(mask, 'mode') ? 'replace' : 'add', path: [...maskPath, 'mode'], value: 'luminance' },
        {
          op: Object.prototype.hasOwnProperty.call(mask, 'revision') ? 'replace' : 'add',
          path: [...maskPath, 'revision'],
          value: {
            id: `${assetId}:revision`,
            origin: 'human',
            sourceRevision: maskEditorLayer.mask.revision?.id ?? maskEditorLayer.mask.assetId,
            algorithm: 'canvasforge.mask-editor.grayscale-composite.v1',
          },
        },
      ], 'Edit mask canvas')
      setMaskEditorDirty(false)
      savedMaskAssetIdRef.current = assetId
      // EDGE-REFINE-02 第二笔：Mask 已成功落主 History。只有显式启用去色边时才继续；
      // 第二笔失败不回滚第一笔、不关闭 Editor，保留重试入口。
      if (edgeDecontaminateSettings.enabled && processor.capabilities.has('decontaminate-color')) {
        try {
          const applied = await runEdgeDecontaminate(session, assetId, edgeDecontaminateSettings)
          if (applied) closeMaskEditor(true)
          else setEdgeDecontaminateFailed(true)
        } catch (error) {
          if (!isAbortError(error)) setEdgeDecontaminateFailed(true)
        }
        return
      }
      closeMaskEditor(true)
    } catch (error) {
      // 过期结果（取消、关闭子会话、其间发生 Undo/Redo）静默丢弃：草稿仍留在子会话里。
      // 只有会话与修订都仍然有效时的真实 Processor 失败才提示，且此时草稿同样保留。
      const sessionAlive = maskEditorSessionRef.current === session
      const jobStillCurrent = sessionAlive
        && maskEditorSessionRef.current?.scopeId === session.scopeId
        && isScopedJobCurrent(scopes, job)
      if (sessionAlive && jobStillCurrent && !isAbortError(error)) {
        setMaskEditorError(processorErrorNotice(error))
      }
    } finally {
      if (maskEditorSessionRef.current === session) setMaskEditorBusy(false)
    }
  }, [closeMaskEditor, edgeDecontaminateSettings, editor, maskEditorDocument, maskEditorEngine, maskEditorLayer, maskEditorProcessor, runEdgeDecontaminate])

  const retryEdgeDecontaminate = useCallback(async (): Promise<void> => {
    const session = maskEditorSessionRef.current
    const maskAssetId = savedMaskAssetIdRef.current
    if (!session || !maskAssetId || edgeDecontaminateRetrying) return
    setEdgeDecontaminateRetrying(true)
    try {
      const applied = await runEdgeDecontaminate(session, maskAssetId, { ...edgeDecontaminateSettings, enabled: true })
      if (applied) closeMaskEditor(true)
      else setEdgeDecontaminateFailed(true)
    } catch (error) {
      if (!isAbortError(error)) setEdgeDecontaminateFailed(true)
    } finally {
      setEdgeDecontaminateRetrying(false)
    }
  }, [closeMaskEditor, edgeDecontaminateRetrying, edgeDecontaminateSettings, runEdgeDecontaminate])

  const toggleGroupExpanded = useCallback((layerId: string) => {
    setCollapsedGroups((current) => {
      const next = new Set(current)
      if (next.has(layerId)) next.delete(layerId)
      else next.add(layerId)
      return next
    })
  }, [])

  const toggleVisibility = useCallback(
    (layerId: string, visible: boolean) => {
      void applyPatches([{
        op: 'replace',
        path: ['layers', layerId, 'visible'],
        value: !visible,
      }])
    },
    [applyPatches],
  )

  const toggleLock = useCallback(
    (layerId: string, locked: boolean) => {
      void applyPatches([{
        op: 'replace',
        path: ['layers', layerId, 'locked'],
        value: !locked,
      }])
    },
    [applyPatches],
  )

  const toggleMask = useCallback((layerId: string, enabled: boolean) => {
    void applyPatches([{
      op: 'replace',
      path: ['layers', layerId, 'mask', 'enabled'],
      value: !enabled,
    }], 'Toggle layer mask')
  }, [applyPatches])

  const selectLayer = useCallback(
    (layerId: string, additive = false) => {
      if (additive) {
        setSelection(selectedSet.has(layerId)
          ? selection.filter((id) => id !== layerId)
          : [...selection, layerId])
        return
      }
      // A normal click keeps the layer selected. Use Shift-click to remove
      // an item from a multi-selection; clicking the active row should not
      // unexpectedly clear Properties and the canvas Selector.
      setSelection([layerId])
    },
    [selectedSet, selection, setSelection],
  )

  const reorderLayer = useCallback((targetLayerId: string) => {
    if (!draggingLayerId) return
    const targetLayer = document.layers[targetLayerId]
    const patches = targetLayer?.type === 'group'
      ? createMoveLayerIntoGroupPatches(document, draggingLayerId, targetLayerId)
      : createReorderLayerPatches(document, draggingLayerId, targetLayerId)
    if (patches.length > 0) void applyPatches(patches, 'Reorder layer')
    setDraggingLayerId(null)
    setDropTargetId(null)
  }, [applyPatches, document, draggingLayerId])

  const assignClipping = useCallback((clippedLayerId: string | null, baseLayerId: string) => {
    if (!clippedLayerId) return
    const result = createClippingPatches(document, clippedLayerId, baseLayerId)
    setClipDropTargetId(null)
    if (result.error) { setClipError(result.error); return }
    setClipError(null)
    void applyPatches(result.patches, 'Clip layer to base')
  }, [applyPatches, document])

  const removeClipping = useCallback((layerId: string) => {
    const patches = createUnclipPatches(document, layerId)
    setClipError(null)
    if (patches.length > 0) void applyPatches(patches, 'Remove clipping mask')
  }, [applyPatches, document])

  useEffect(() => {
    if (!draggingLayerId) return
    const findZone = (x: number, y: number, attr: string): Element | undefined => {
      const stack = typeof window.document.elementsFromPoint === 'function' ? window.document.elementsFromPoint(x, y) : []
      return stack.find((element) => element instanceof Element && element.hasAttribute(attr))
    }
    const onDragOver = (event: DragEvent): void => {
      // 只要指针在 Layers 面板内就允许 drop（目标可能被 canvas/浮层短暂遮挡），
      // 真正是否处理由 drop 时命中的投放区决定。
      const panel = window.document.querySelector('[data-canvasforge-region="layers-panel"]')
      const rect = panel?.getBoundingClientRect()
      if (!rect) return
      if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) {
        event.preventDefault()
      }
    }
    const onDrop = (event: DragEvent): void => {
      if (handledClipDropRef.current) return
      const clipZone = findZone(event.clientX, event.clientY, 'data-canvasforge-layer-clip-drop')
      const unclipZone = findZone(event.clientX, event.clientY, 'data-canvasforge-layer-unclip-drop')
      if (!clipZone && !unclipZone) return
      event.preventDefault()
      event.stopPropagation()
      handledClipDropRef.current = true
      window.setTimeout(() => { handledClipDropRef.current = false }, 0)
      if (clipZone) {
        const baseId = clipZone.getAttribute('data-canvasforge-layer-clip-drop')
        if (baseId) assignClipping(draggingLayerId, baseId)
      } else {
        removeClipping(draggingLayerId)
      }
    }
    window.document.addEventListener('dragover', onDragOver, true)
    window.document.addEventListener('drop', onDrop, true)
    return () => {
      window.document.removeEventListener('dragover', onDragOver, true)
      window.document.removeEventListener('drop', onDrop, true)
    }
  }, [assignClipping, draggingLayerId, removeClipping])

  const startRename = useCallback((layer: EditorLayer) => {
    setEditingLayerId(layer.id)
    setEditingName(layer.name)
  }, [])

  const finishRename = useCallback((layerId: string) => {
    const patches = createRenameLayerPatches(document, layerId, editingName)
    if (patches.length > 0) void applyPatches(patches, 'Rename layer')
    setEditingLayerId(null)
  }, [applyPatches, document, editingName])

  const openContextMenu = useCallback((event: React.MouseEvent, targetLayerId?: string) => {
    event.preventDefault()
    if (targetLayerId && !selectedSet.has(targetLayerId)) setSelection([targetLayerId])
    setContextMenu({ x: event.clientX, y: event.clientY, targetLayerId })
  }, [selectedSet, setSelection])

  if (nodes.length === 0) {
    return (
      <div className="canvasforge-layers-panel">
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.layers.empty')}</p>
      </div>
    )
  }

  return (
    <div className="canvasforge-layers-panel" data-canvasforge-region="layers-panel" onContextMenu={(event) => openContextMenu(event)}>
      {nodes.map(({ layer, depth }) => (
        <div
          key={layer.id}
          className="canvasforge-layer-item"
          data-selected={selectedSet.has(layer.id)}
          data-layer-type={layer.type}
          data-layer-id={layer.id}
          data-drop-target={dropTargetId === layer.id}
          draggable
          style={{ paddingLeft: `${8 + depth * 16}px` }}
          onDragStart={(event) => {
            setDraggingLayerId(layer.id)
            event.dataTransfer.effectAllowed = 'linkMove'
            event.dataTransfer.setData('text/plain', layer.id)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setDropTargetId(layer.id)
          }}
          onDrop={(event) => {
            event.preventDefault()
            reorderLayer(layer.id)
          }}
          onDragEnd={() => {
            setDraggingLayerId(null)
            setDropTargetId(null)
            setClipDropTargetId(null)
            setUnclipDropActive(false)
          }}
          onClick={(event) => selectLayer(layer.id, event.shiftKey)}
          onContextMenu={(event) => openContextMenu(event, layer.id)}
        >
          <button
            type="button"
            className="canvasforge-layer-visibility"
            aria-label={layer.visible ? t('panel.canvasforge.builtin.layers.hideLayer') : t('panel.canvasforge.builtin.layers.showLayer')}
            aria-pressed={layer.visible}
            onClick={(e) => {
              e.stopPropagation()
              toggleVisibility(layer.id, layer.visible)
            }}
          >
            {/*
              * SVG 而不是 emoji。
              *
              * 👁 在不同系统上字形差异很大（有的带彩色、有的偏大、有的缺字），
              * 且与面板其余线性图标不是同一套语言。这里自绘一个 1.5px 线性眼睛，
              * 隐藏态画一道斜杠——比一个破折号更能表达"关掉了"。
              */}
            <VisibilityIcon visible={layer.visible} />
          </button>
          {layer.type === 'group' ? (
            <button
              type="button"
              className="canvasforge-layer-thumbnail canvasforge-layer-thumbnail-toggle"
              aria-label={collapsedGroups.has(layer.id) ? t('panel.canvasforge.builtin.layers.expandGroup') : t('panel.canvasforge.builtin.layers.collapseGroup')}
              aria-expanded={!collapsedGroups.has(layer.id)}
              onClick={(event) => {
                event.stopPropagation()
                toggleGroupExpanded(layer.id)
              }}
            >
              <LayerThumbnail layer={layer} document={document} />
              <span className="canvasforge-layer-expand-mark" aria-hidden="true">{collapsedGroups.has(layer.id) ? '+' : '−'}</span>
            </button>
          ) : (
            <span
              className={editTarget?.layerId === layer.id && editTarget.kind === 'content'
                ? 'canvasforge-layer-thumbnail is-edit-target'
                : 'canvasforge-layer-thumbnail'}
              role="button"
              tabIndex={0}
              data-canvasforge-edit-target="content"
              data-canvasforge-edit-target-layer={layer.id}
              data-canvasforge-edit-target-active={editTarget?.layerId === layer.id && editTarget.kind === 'content' ? 'true' : undefined}
              aria-label={t('panel.canvasforge.builtin.layers.editContentTarget')}
              aria-pressed={editTarget?.layerId === layer.id && editTarget.kind === 'content'}
              onClick={(event) => {
                event.stopPropagation()
                selectLayer(layer.id)
                setEditTarget({ layerId: layer.id, kind: 'content' })
              }}
            >
              <LayerThumbnail layer={layer} document={document} />
            </span>
          )}
          {layer.mask && document.extensionData?.['canvasforge.maskEditorCanvas'] !== true && (
            <button
              type="button"
              className="canvasforge-layer-mask-cell"
              title={t('panel.canvasforge.builtin.layers.maskCellTitle')}
              aria-label={t('panel.canvasforge.builtin.layers.maskCellLabel')}
              data-canvasforge-edit-target="mask"
              data-canvasforge-edit-target-layer={layer.id}
              data-canvasforge-edit-target-active={editTarget?.layerId === layer.id && editTarget.kind === 'mask' ? 'true' : undefined}
              aria-pressed={editTarget?.layerId === layer.id && editTarget.kind === 'mask'}
              onClick={(event) => {
                event.stopPropagation()
                selectLayer(layer.id)
                setEditTarget({ layerId: layer.id, kind: 'mask' })
              }}
              onDoubleClick={(event) => {
                event.stopPropagation()
                selectLayer(layer.id)
                openMaskEditor(layer.id)
              }}
            >
              <MaskThumbnail layer={layer} document={document} />
            </button>
          )}
          {(() => {
            const resolution = resolveClippingBase(document, layer.id)
            const base = resolution.baseLayerId ? document.layers[resolution.baseLayerId] : undefined
            if (!layer.clipping?.enabled || !base) return null
            return (
              <span
                className="canvasforge-layer-clipped-badge"
                data-canvasforge-layer-clipped={layer.id}
                data-canvasforge-layer-clipped-base={base.id}
                title={t('panel.canvasforge.builtin.layers.clippedTo', { name: base.name })}
                onDoubleClick={(event) => {
                  if (event.target instanceof HTMLElement && event.target.closest('[data-canvasforge-layer-unclip]')) return
                  event.stopPropagation()
                  openClippingEditor(layer.id)
                }}
              >
                {t('panel.canvasforge.builtin.layers.clippedTo', { name: base.name })}
                <button type="button" data-canvasforge-layer-unclip={layer.id} title={t('panel.canvasforge.builtin.layers.unclipTitle')} onClick={(event) => { event.stopPropagation(); removeClipping(layer.id) }}>×</button>
              </span>
            )
          })()}
          {editingLayerId === layer.id ? (
            <input
              className="canvasforge-layer-name-input"
              aria-label={t('panel.canvasforge.builtin.layers.layerNameLabel')}
              value={editingName}
              autoFocus
              onChange={(event) => setEditingName(event.target.value)}
              onBlur={() => finishRename(layer.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') finishRename(layer.id)
                if (event.key === 'Escape') setEditingLayerId(null)
              }}
              onClick={(event) => event.stopPropagation()}
            />
          ) : (
            <span className="canvasforge-layer-name" onDoubleClick={(event) => { event.stopPropagation(); startRename(layer) }}>
              {layer.name}
            </span>
          )}
          {layer.mask && (
            <button
              type="button"
              className="canvasforge-layer-mask-badge"
              title={layer.mask.enabled === false ? t('panel.canvasforge.builtin.layers.enableMask') : t('panel.canvasforge.builtin.layers.disableMask')}
              aria-label={layer.mask.enabled === false ? t('panel.canvasforge.builtin.layers.enableMask') : t('panel.canvasforge.builtin.layers.disableMask')}
              aria-pressed={layer.mask.enabled !== false}
              onClick={(event) => {
                event.stopPropagation()
                toggleMask(layer.id, layer.mask?.enabled !== false)
              }}
            >
              M
            </button>
          )}
          <button
            type="button"
            className="canvasforge-layer-lock"
            aria-label={layer.locked ? t('panel.canvasforge.builtin.layers.unlockLayer') : t('panel.canvasforge.builtin.layers.lockLayer')}
            aria-pressed={layer.locked}
            onClick={(e) => {
              e.stopPropagation()
              toggleLock(layer.id, layer.locked)
            }}
          >
            {/* 与可见性同规格的 SVG 锁，不再用 emoji：字形随系统变，且会带彩色。 */}
            {layer.locked && <LockIcon />}
          </button>
          <span
            className={`canvasforge-layer-clip-drop${clipDropTargetId === layer.id ? ' is-active' : ''}`}
            data-canvasforge-layer-clip-drop={layer.id}
            data-active={clipDropTargetId === layer.id ? 'true' : undefined}
            title={t('panel.canvasforge.builtin.layers.clipDropTitle')}
            onDragOver={(event) => {
              event.preventDefault()
              event.stopPropagation()
              event.dataTransfer.dropEffect = 'link'
              if (draggingLayerId && draggingLayerId !== layer.id) setClipDropTargetId(layer.id)
            }}
            onDragLeave={(event) => { event.stopPropagation(); if (clipDropTargetId === layer.id) setClipDropTargetId(null) }}
            onDrop={(event) => {
              event.preventDefault()
              event.stopPropagation()
              if (draggingLayerId) assignClipping(draggingLayerId, layer.id)
            }}
          >{t(draggingLayerId ? 'panel.canvasforge.builtin.layers.clipDropActive' : 'panel.canvasforge.builtin.layers.clipDrop')}</span>
        </div>
      ))}
      {clipError && <p className="canvasforge-layer-clip-error" role="alert" data-canvasforge-layer-clip-error>{t('panel.canvasforge.builtin.layers.clipError.' + clipError, { defaultValue: clipError })}</p>}
      <div
        className={`canvasforge-layer-unclip-drop${unclipDropActive ? ' is-active' : ''}`}
        data-canvasforge-layer-unclip-drop
        data-active={unclipDropActive ? 'true' : undefined}
        onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'link'; if (draggingLayerId) setUnclipDropActive(true) }}
        onDragLeave={(event) => { event.stopPropagation(); setUnclipDropActive(false) }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setUnclipDropActive(false)
          if (draggingLayerId) removeClipping(draggingLayerId)
        }}
      >{t('panel.canvasforge.builtin.layers.unclipDrop')}</div>
      {contextMenu && (
        <LayerActionsMenu
          x={contextMenu.x}
          y={contextMenu.y}
          targetLayerId={contextMenu.targetLayerId}
          onClose={() => setContextMenu(null)}
          onRequestTexture={openTexturePicker}
          {...(menuConfig ? { config: menuConfig } : {})}
        />
      )}
      {maskEditorDocument && (maskEditorMode !== 'raster' || maskEditorLayer?.type === 'image') && (
        <div ref={maskEditorModalRef} className="canvasforge-mask-editor-backdrop" data-canvasforge-region="mask-editor-modal" data-canvasforge-keyboard-scope-boundary data-mask-editor-dirty={maskEditorDirty} data-mask-editor-mode={maskEditorMode} data-mask-editor-layer-count={maskEditorDocument ? Object.keys(maskEditorDocument.layers).length : 0} data-mask-editor-shape-count={maskEditorDocument ? Object.values(maskEditorDocument.layers).filter((layer) => layer.type === 'shape').length : 0} data-mask-editor-target-layer-id={maskEditorLayer?.id} data-mask-editor-scope-id={maskEditorScope?.scopeId} data-mask-editor-session-revision={maskEditorScope?.sessionRevision ?? 0}>
          <section className="canvasforge-mask-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="canvasforge-mask-editor-title">
            <header className="canvasforge-mask-editor-header">
              <div>
                <strong id="canvasforge-mask-editor-title">{t('panel.canvasforge.builtin.layers.editor.title')}</strong>
                <span>{t('panel.canvasforge.builtin.layers.editor.subtitle', { layer: maskEditorLayer?.name ?? '' })}</span>
              </div>
              {/*
                * 实时预览放在最右，并带状态图标。
                *
                * 它是一个"开关"，不是一个动作：只有图标能让人一眼看出当前是开还是关，
                * 纯文字按钮无论开着关着都长一样。
                */}
              {maskEditorMode === 'raster' && (
              <button
                  className="canvasforge-mask-editor-live"
                  type="button"
                  data-canvasforge-mask-live-preview-toggle
                  aria-pressed={maskLivePreviewEnabled}
                  disabled={!maskEditorEngine || !maskEditorLayer?.mask}
                  onClick={() => void toggleMaskLivePreview()}
                >
                  <LivePreviewIcon active={maskLivePreviewEnabled} />
                  {t('panel.canvasforge.builtin.layers.editor.livePreview')}
                </button>
              )}
              <button type="button" aria-label={t('panel.canvasforge.builtin.layers.editor.close')} onClick={() => closeMaskEditor()}>×</button>
            </header>
            <div className="canvasforge-mask-editor-body" data-mask-editing="true">
            {/*
              * 蒙版滤镜放在右侧栏，而不是画布下方。
              *
              * 它是"对整张蒙版做的事情"，与画笔涂抹是两类操作：画笔在画布上用，
              * 滤镜在参数里调。放进右栏后，画布下方只留画笔工具条一行。
              */}
            {maskEditorMode === 'raster' && (
            <aside className="canvasforge-mask-editor-aside" data-canvasforge-region="mask-editor-aside">                <MaskFilterBar
                    processor={editor.processor}
                    disabled={!maskEditorApplyPatches || !maskEditorEngine}
                    getMaskSource={async () => {
                      if (!maskEditorEngine || !maskEditorDocument) return undefined
                      try {
                        const blob = await maskEditorEngine.export({ format: 'image/png' })
                        return {
                          blob,
                          width: maskEditorDocument.canvas.width,
                          height: maskEditorDocument.canvas.height,
                          mimeType: 'image/png' as const,
                        }
                      } catch {
                        return undefined
                      }
                    }}
                    applyMaskResult={async (blob, width, height, shouldApply) => {
                      if (!maskEditorApplyPatches || !maskEditorLayer?.mask) throw new Error('Mask editor is not ready for mask filters.')
                      const dataUrl = await blobToDataUrl(blob)
                      // FIX-MASKFILTER-RACE：异步转换完成后、**实际写入前**复核目标/会话；
                      // 期间换图层/文档/revision 改变 ⇒ 不写回（返回 false，UI 静默丢弃）。
                      if (!shouldApply()) return false
                      // 子文档里的蒙版画布图层 id 与宿主图层 id 不同（见 createMaskEditorDocument）。
                      const childLayerId = `${maskEditorLayer.id}:mask-editor-layer`
                      const assetId = `${maskEditorLayer.id}:mask-filter:${Date.now()}`
                      await maskEditorApplyPatches([
                        {
                          op: 'add',
                          path: ['assets', assetId],
                          value: {
                            id: assetId,
                            kind: 'image',
                            mimeType: 'image/png',
                            source: { kind: 'data', data: dataUrl },
                            width,
                            height,
                          },
                        },
                        { op: 'replace', path: ['layers', childLayerId, 'mask', 'assetId'], value: assetId },
                      ], 'Mask filter')
                      return true
                    }}
                    resetKey={`${maskEditorLayer?.id ?? ''}:${maskEditorScope?.sessionRevision ?? 0}`}
                  />
              </aside>
            )}

              {maskEditorMode === 'raster' && maskLivePreviewEnabled && maskEditorDocument && (
                <MaskLivePreview
                  source={maskLivePreviewSource}
                  engine={maskEditorEngine}
                  documentWidth={maskEditorDocument.canvas.width}
                  documentHeight={maskEditorDocument.canvas.height}
                  sessionRevision={maskEditorScope?.sessionRevision ?? 0}
                  inverted={Boolean(maskEditorLayer?.mask?.inverted)}
                  previewMaskUrl={maskLivePreviewMaskUrl}
                  documentBackdrop={maskLivePreviewBackdrop}
                />
              )}
              <BrushHostContext.Provider value={maskBrushHost}>
              <EditorWorkspace
                key={maskEditorDocument.id}
                engineFactory={editor.engineFactory}
                plugins={MASK_EDITOR_PLUGINS}
                /* 子文档没有文档级菜单动作：内嵌工作台若带菜单栏，会出现"撤销的是哪个文档"
                   这类无解问题，也会盖住弹窗自己的按钮行。 */
                showMenuBar={false}
                layoutStorage={maskEditorLayoutStorage}
                processor={maskEditorMode === 'raster' ? maskEditorProcessor : undefined}
                document={maskEditorDocument}
                /* 子会话必须继承宿主的 locale：不传的话它会按浏览器 locale 自己协商，
                   于是 zh-CN 工作区里打开 Mask Editor 会混进英文（且运行时切换不影响它）。 */
                locale={locale}
                hiddenPanelIds={maskEditorMode === 'raster' ? maskEditorHiddenPanelIds : vectorMaskEditorHiddenPanelIds}
                initialSelection={maskEditorMode === 'raster'
                  ? [`${maskEditorLayer?.id ?? ''}:mask-editor-layer`]
                  : maskEditorMode === 'vector'
                    ? (vectorMaskSourceId ? [vectorMaskSourceId] : [])
                    : (clippingEditor ? [clippingEditor.baseId] : [])}
                onEngineReady={setMaskEditorEngine}
                onActiveToolChange={setMaskEditorActiveTool}
                onApplyPatchesReady={registerMaskEditorApplyPatches}
                onDocumentChange={(next) => {
                  setMaskEditorDocument(next)
                  setMaskEditorDirty(maskEditorBaseline === null || createDocumentResetPatches(next, maskEditorBaseline).length > 0)
                  // 子文档的任何变更（画笔、对象工具、Undo/Redo、还原）都推进会话修订，
                  // 使以旧修订开始的异步作业在返回时被判为过期。
                  bumpMaskEditorScopeRevision()
                }}
              />
              {maskEditorMode === 'raster' && (
              <MagicBrushBar
                  /*
                   * 打开窗口即进入可涂状态。
                   *
                   * 用户双击蒙版缩略图就是为了改蒙版，进来却看到"魔法笔刷未开启"
                   * 再点一次开关，是多余的一步；未激活态在这个窗口里没有存在理由。
                   */
                  /*
                   * 控制交给顶部参数栏：画布层只保留涂抹与预览。
                   *
                   * 魔法笔刷/边缘精修现在是左侧工具栏里的两个独立工具，
                   * 选中哪个，顶部就显示哪组参数。
                   */
                  hideControls
                  interactive={maskEditorActiveTool === MAGIC_BRUSH_TOOL_ID
                    || maskEditorActiveTool === EDGE_REFINE_TOOL_ID}
                  processor={maskEditorProcessor ?? editor.processor ?? undefined}
                  documentId={editor.document.id}
                  layerId={maskEditorLayer?.id ?? ''}
                  sessionRevision={maskEditorScope?.sessionRevision ?? 0}
                  disabled={!maskEditorApplyPatches || !maskEditorEngine}
                  decontaminateCapable={editor.processor?.capabilities.has('decontaminate-color') === true}
                  onDecontaminateChange={setEdgeDecontaminateSettings}
                  onPreviewMaskChange={setMaskLivePreviewMaskUrl}
                  hideOverlays={maskLivePreviewEnabled}
                  getSource={async () => {
                    if (!maskEditorLayer || maskEditorLayer.type !== 'image') return undefined
                    return resolveMaskEditorLayerSource(
                      document,
                      maskEditorLayer,
                      maskEditorDocument?.canvas.width ?? maskEditorLayer.size.width,
                      maskEditorDocument?.canvas.height ?? maskEditorLayer.size.height,
                    )
                  }}
                  getMaskSource={async () => {
                    if (!maskEditorEngine || !maskEditorDocument) return undefined
                    try {
                      const blob = await maskEditorEngine.export({ format: 'image/png' })
                      return {
                        blob,
                        width: maskEditorDocument.canvas.width,
                        height: maskEditorDocument.canvas.height,
                        mimeType: 'image/png' as const,
                      }
                    } catch {
                      return undefined
                    }
                  }}
                  applyMaskResult={async (dataUrl, width, height, shouldApply) => {
                    if (!maskEditorApplyPatches || !maskEditorLayer?.mask) return false
                    if (!shouldApply()) return false
                    const childLayerId = `${maskEditorLayer.id}:mask-editor-layer`
                    const assetId = `${maskEditorLayer.id}:magic-brush:${Date.now()}`
                    await maskEditorApplyPatches([
                      {
                        op: 'add',
                        path: ['assets', assetId],
                        value: {
                          id: assetId,
                          kind: 'image',
                          mimeType: 'image/png',
                          source: { kind: 'data', data: dataUrl },
                          width,
                          height,
                        },
                      },
                      { op: 'replace', path: ['layers', childLayerId, 'mask', 'assetId'], value: assetId },
                    ], 'Magic brush matte')
                    return true
                  }}
                />
              )}
              </BrushHostContext.Provider>
            </div>


            {/*
              未保存退出确认：React 层，不用浏览器原生 confirm。
              原生弹窗冻结页面、外观与产品无关，也无法跟随主题与语言。
            */}
            {discardConfirmOpen && (
              <div className="canvasforge-confirm-backdrop" role="presentation" data-canvasforge-region="mask-editor-discard-confirm">
                <div className="canvasforge-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="canvasforge-mask-discard-title">
                  <p id="canvasforge-mask-discard-title">{t('panel.canvasforge.builtin.layers.editor.confirmDiscard')}</p>
                  <div className="canvasforge-confirm-actions">
                    <button type="button" data-canvasforge-confirm="cancel" onClick={() => setDiscardConfirmOpen(false)}>
                      {t('panel.canvasforge.builtin.layers.editor.discardCancel')}
                    </button>
                    <button
                      type="button"
                      data-canvasforge-confirm="discard"
                      onClick={() => {
                        setDiscardConfirmOpen(false)
                        closeMaskEditor(true)
                      }}
                    >
                      {t('panel.canvasforge.builtin.layers.editor.discardConfirm')}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <footer className="canvasforge-mask-editor-footer">
              {/*
                这个容器是**双用途**的（无错误 = role=status 的状态行；有错误 = role=alert），
                因此容器语义留在本地，主文案/详情改用与其它三处共享的 `ProcessorErrorContent`：
                稳定 code 走 `data-canvasforge-error-code`，原始 cause 链只进折叠的"详情"。
              */}
              <div
                className="canvasforge-mask-editor-message"
                role={maskEditorError || edgeDecontaminateFailed ? 'alert' : 'status'}
                data-mask-editor-error={maskEditorError?.detail ?? undefined}
                data-canvasforge-error-code={edgeDecontaminateFailed ? 'edge-decontaminate-failed' : maskEditorError ? maskEditorError.code ?? 'panel' : undefined}
              >
                {edgeDecontaminateFailed
                  ? <span data-canvasforge-edge-decontaminate-error>{t('panel.canvasforge.builtin.layers.editor.edgeRefine.decontaminateFailed')}</span>
                  : maskEditorError
                  ? <ProcessorErrorContent notice={maskEditorError} />
                  : (maskEditorMode !== 'raster' || editor.processor?.capabilities.has('filter')
                    ? maskEditorDirty ? t('panel.canvasforge.builtin.layers.editor.unsaved') : t('panel.canvasforge.builtin.layers.editor.idleHint')
                    : t('panel.canvasforge.builtin.layers.editor.unavailable'))}
              </div>
              <div className="canvasforge-mask-editor-actions">
                {edgeDecontaminateFailed && (
                  <button type="button" data-canvasforge-action="mask-editor-retry-decontaminate" disabled={maskEditorBusy || edgeDecontaminateRetrying} onClick={() => { void retryEdgeDecontaminate() }}>
                    {t('panel.canvasforge.builtin.layers.editor.edgeRefine.retryDecontaminate')}
                  </button>
                )}
                <button type="button" data-canvasforge-action="mask-editor-reset" disabled={maskEditorBusy || !maskEditorDirty || !maskEditorApplyPatches} onClick={resetMaskEditor}>{t('panel.canvasforge.builtin.layers.editor.reset')}</button>
                {/*
                  取消必须始终可用：规范 §5 要求「异步任务处理中 Undo、取消、切文档」都要能放弃
                  在途结果。若在这里按 busy 禁用，用户就被迫等待一个可能很慢的 Processor 任务，
                  「取消后迟到返回不写回」也就无法从界面触发。
                */}
                <button type="button" data-canvasforge-action="mask-editor-discard" onClick={() => closeMaskEditor(true)}>{t('panel.canvasforge.builtin.layers.editor.discard')}</button>
                <button
                  type="button"
                  data-canvasforge-action="mask-editor-save"
                  className="is-primary"
                  disabled={maskEditorMode !== 'raster'
                    ? maskEditorBusy || !maskEditorDirty || !maskEditorEngine
                    : maskEditorBusy || edgeDecontaminateFailed || savedMaskAssetIdRef.current !== null || !maskEditorDirty || !maskEditorEngine || !editor.processor?.capabilities.has('filter')}
                  onClick={() => { void (maskEditorMode === 'vector' ? saveVectorMaskEditor() : maskEditorMode === 'clipping' ? saveClippingEditor() : saveMaskEditor()) }}
                >
                  {maskEditorBusy ? t('panel.canvasforge.builtin.layers.editor.saving') : t('panel.canvasforge.builtin.layers.editor.save')}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </div>
  )
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`
}

/**
 * 遮罩编辑窗口里不显示任何右侧面板。
 *
 * 这个窗口只有一个任务：把蒙版的某个区域补上或擦掉。右侧的属性、图层、
 * 蒙版面板在这里都是干扰——图层不能增删、属性改了也只在临时文档里生效，
 * 摆在那里只会让人以为能改。窗口里留下的只有画笔工具条和"保存/取消"。
 */
/**
 * 实时预览状态图标：开启是实心圆点，关闭是空心。
 *
 * 用"点"而不是"眼睛"：眼睛表达的是图层可见性，这里表达的是"这个视图是否
 * 跟着蒙版实时更新"，两者含义不同，图标不该复用。
 */
function LivePreviewIcon({ active }: { active: boolean }): React.ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4" fill={active ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.25" />
    </svg>
  )
}

const vectorMaskEditorHiddenPanelIds = [
  'canvasforge.builtin.masks',
  'canvasforge.builtin.channels',
  'canvasforge.builtin.adjustments',
  'canvasforge.builtin.image-metadata',
  'canvasforge.builtin.apng',
] as const

const maskEditorHiddenPanelIds = [
  'canvasforge.builtin.masks',
  'canvasforge.builtin.layers',
  'canvasforge.builtin.properties',
  'canvasforge.builtin.channels',
  'canvasforge.builtin.adjustments',
] as const


function createDocumentResetPatches(current: EditorDocument, baseline: EditorDocument): DocumentPatch[] {
  const keys = new Set([...Object.keys(current), ...Object.keys(baseline)])
  keys.delete('id')
  keys.delete('schemaVersion')

  const patches: DocumentPatch[] = []
  for (const key of keys) {
    const currentHasKey = Object.prototype.hasOwnProperty.call(current, key)
    const baselineHasKey = Object.prototype.hasOwnProperty.call(baseline, key)
    if (!baselineHasKey && currentHasKey) {
      patches.push({ op: 'remove', path: [key] })
      continue
    }
    if (baselineHasKey && !currentHasKey) {
      patches.push({ op: 'add', path: [key], value: baseline[key as keyof EditorDocument] })
      continue
    }
    if (JSON.stringify(current[key as keyof EditorDocument]) !== JSON.stringify(baseline[key as keyof EditorDocument])) {
      patches.push({ op: 'replace', path: [key], value: baseline[key as keyof EditorDocument] })
    }
  }
  return patches
}

function snapshotMaskEditorTarget(
  document: EditorDocument,
  layer: Extract<EditorLayer, { type: 'image' }>,
): MaskEditorTargetSnapshot {
  return {
    documentId: document.id,
    layerId: layer.id,
    sourceAssetId: layer.assetId,
    maskState: JSON.stringify(layer.mask),
  }
}

function isMaskEditorTargetCurrent(document: EditorDocument, target: MaskEditorTargetSnapshot): boolean {  if (document.id !== target.documentId) return false
  const layer = document.layers[target.layerId]
  return layer?.type === 'image'
    && layer.assetId === target.sourceAssetId
    && JSON.stringify(layer.mask) === target.maskState
}

function createMaskEditorDocument(source: EditorDocument, target: Extract<EditorLayer, { type: 'image' }>): EditorDocument {
  const originalMask = target.mask!
  const sourceAsset = originalMask.assetId ? source.assets[originalMask.assetId] : undefined
  const width = Math.max(1, Math.round(sourceAsset?.width ?? target.size.width))
  const height = Math.max(1, Math.round(sourceAsset?.height ?? target.size.height))
  const layerId = `${target.id}:mask-editor-layer`
  const whiteAssetId = `${target.id}:mask-editor-white`
  const whiteSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="white"/></svg>`
  const maskLayer: Extract<EditorLayer, { type: 'image' }> = {
    id: layerId,
    type: 'image',
    name: 'Mask grayscale canvas',
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over',
    size: { width, height },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: whiteAssetId,
    mask: { ...originalMask, mode: 'luminance', inverted: false, enabled: true },
  }
  return {
    ...source,
    id: `${source.id}:${target.id}:mask-editor`,
    metadata: { ...source.metadata, name: `${target.name} Mask Editor` },
    extensionData: { ...source.extensionData, 'canvasforge.maskEditorCanvas': true },
    canvas: { width, height, background: { kind: 'solid', color: '#000000' } },
    assets: {
      ...source.assets,
      [whiteAssetId]: {
        id: whiteAssetId,
        kind: 'image',
        mimeType: 'image/svg+xml',
        source: { kind: 'data', data: `data:image/svg+xml,${encodeURIComponent(whiteSvg)}` },
        width,
        height,
      },
    },
    layers: { [layerId]: maskLayer },
    rootLayerIds: [layerId],
  }
}

/**
 * vector mask 的 Mask Editor：只显示 mask 源图层（连同必要的祖先组），
 * 让用户像普通图层一样移动/缩放/改形状；保存时写回主文档的同一图层。
 */
function createVectorMaskEditorDocument(
  source: EditorDocument,
  target: Extract<EditorLayer, { type: 'image' }>,
): EditorDocument {
  const sourceId = target.mask?.sourceLayerId
  const sourceLayer = sourceId ? source.layers[sourceId] : undefined
  if (!sourceLayer) return createMaskEditorDocument(source, target)

  const chain: EditorLayer[] = []
  let cursor: EditorLayer | undefined = sourceLayer
  const visited = new Set<string>()
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id)
    chain.unshift(cursor)
    cursor = cursor.parentId ? source.layers[cursor.parentId] : undefined
  }

  const layers: Record<string, EditorLayer> = {}
  for (let index = 0; index < chain.length; index += 1) {
    const layer = chain[index]!
    if (layer.type === 'group') {
      layers[layer.id] = {
        ...layer,
        visible: true,
        locked: true,
        // 只保留通往 mask 源的那一条链，避免兄弟图层干扰编辑。
        childIds: index + 1 < chain.length ? [chain[index + 1]!.id] : [],
        mask: undefined,
      }
    } else {
      layers[layer.id] = { ...layer, visible: true, locked: false }
    }
  }

  return {
    ...source,
    id: `${source.id}:${target.id}:vector-mask-editor`,
    metadata: { ...source.metadata, name: `${target.name} Mask Source Editor` },
    extensionData: { ...(source.extensionData ?? {}), 'canvasforge.vectorMaskEditor': true },
    canvas: {
      width: Math.max(1, source.canvas.width),
      height: Math.max(1, source.canvas.height),
      background: { kind: 'solid', color: '#161616' },
    },
    layers,
    rootLayerIds: [chain[0]!.id],
  }
}

/** clipping 链的独立编辑文档：base + 所有 clipped 图层及其子树，外加必要的祖先组。 */
function createClippingEditorDocument(
  source: EditorDocument,
  baseId: string,
  contentIds: readonly string[],
): EditorDocument | undefined {
  if (!source.layers[baseId]) return undefined
  const included = new Set<string>()
  const collect = (id: string): void => {
    const layer = source.layers[id]
    if (!layer || included.has(id)) return
    included.add(id)
    if (layer.type === 'group') layer.childIds.forEach(collect)
  }
  collect(baseId)
  contentIds.forEach(collect)

  const ancestors = new Set<string>()
  for (const id of [...included]) {
    let parentId = source.layers[id]?.parentId ?? null
    while (parentId) {
      if (!included.has(parentId)) ancestors.add(parentId)
      parentId = source.layers[parentId]?.parentId ?? null
    }
  }
  const all = new Set([...included, ...ancestors])
  const layers: Record<string, EditorLayer> = {}
  for (const id of all) {
    const layer = source.layers[id]
    if (!layer) continue
    if (layer.type === 'group') {
      layers[id] = {
        ...layer,
        visible: true,
        mask: included.has(id) ? layer.mask : undefined,
        childIds: layer.childIds.filter((childId) => all.has(childId)),
      }
    } else {
      layers[id] = { ...layer, visible: true }
    }
  }
  const rootLayerIds = [...all].filter((id) => {
    const parentId = source.layers[id]?.parentId
    return !parentId || !all.has(parentId)
  })
  return {
    ...source,
    id: `${source.id}:${baseId}:clipping-editor`,
    metadata: { ...source.metadata, name: `${source.layers[baseId]?.name ?? 'Clipping'} Editor` },
    extensionData: {
      ...(source.extensionData ?? {}),
      'canvasforge.clippingEditor': true,
      'canvasforge.clippingEditorAncestors': [...ancestors],
    },
    canvas: {
      width: Math.max(1, source.canvas.width),
      height: Math.max(1, source.canvas.height),
      background: { kind: 'solid', color: '#161616' },
    },
    layers,
    rootLayerIds,
  }
}

/** 把 clipping 编辑器的修改写回主文档（祖先组只回写 transform/size）。 */
function createClippingEditorPatches(
  edited: EditorDocument,
  main: EditorDocument,
  sourceIds: readonly string[],
): DocumentPatch[] {
  const ancestorList = edited.extensionData?.['canvasforge.clippingEditorAncestors']
  const ancestors = new Set(Array.isArray(ancestorList) ? ancestorList.filter((value): value is string => typeof value === 'string') : [])
  const wanted = new Set(sourceIds)
  const patches: DocumentPatch[] = []
  for (const [id, layer] of Object.entries(edited.layers)) {
    const previous = main.layers[id]
    if (!previous) continue
    if (ancestors.has(id)) {
      if (previous.type === 'group' && layer.type === 'group') {
        if (JSON.stringify(layer.transform) !== JSON.stringify(previous.transform)) {
          patches.push({ op: 'replace', path: ['layers', id, 'transform'], value: layer.transform })
        }
        if (JSON.stringify(layer.size) !== JSON.stringify(previous.size)) {
          patches.push({ op: 'replace', path: ['layers', id, 'size'], value: layer.size })
        }
      }
      continue
    }
    if (!wanted.has(id) && !previous.parentId && !wanted.has(id)) {
      // 非 clipping 链的辅助层不写回（防御性）。
    }
    if (!wanted.has(id)) continue
    const nextValue = { ...layer, parentId: previous.parentId, visible: previous.visible }
    if (JSON.stringify(nextValue) !== JSON.stringify(previous)) {
      patches.push({ op: 'replace', path: ['layers', id], value: nextValue })
    }
  }
  // 子树中的内容层（非 sourceIds 的 base/content 子层）也要写回：编辑文档里它们都在 included 中。
  for (const [id, layer] of Object.entries(edited.layers)) {
    if (ancestors.has(id) || wanted.has(id)) continue
    const previous = main.layers[id]
    if (!previous) continue
    const nextValue = { ...layer, parentId: previous.parentId, visible: previous.visible }
    if (JSON.stringify(nextValue) !== JSON.stringify(previous)) {
      patches.push({ op: 'replace', path: ['layers', id], value: nextValue })
    }
  }
  return patches
}

/** 把 Mask Editor 里对源图层（及其祖先组 transform/size）的修改写回主文档。 */
function createVectorMaskSourcePatches(
  edited: EditorDocument,
  main: EditorDocument,
  sourceId: string,
): DocumentPatch[] {
  const source = edited.layers[sourceId]
  const original = main.layers[sourceId]
  if (!source || !original) return []
  const patches: DocumentPatch[] = []

  let cursor: EditorLayer | undefined = source
  const visited = new Set<string>()
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id)
    const previous = main.layers[cursor.id]
    if (previous) {
      if (cursor.id === sourceId) {
        const nextValue = { ...source, parentId: original.parentId, visible: original.visible }
        if (JSON.stringify(nextValue) !== JSON.stringify(original)) {
          patches.push({ op: 'replace', path: ['layers', sourceId], value: nextValue })
        }
      } else if (cursor.type === 'group' && previous.type === 'group') {
        if (JSON.stringify(cursor.transform) !== JSON.stringify(previous.transform)) {
          patches.push({ op: 'replace', path: ['layers', cursor.id, 'transform'], value: cursor.transform })
        }
        if (JSON.stringify(cursor.size) !== JSON.stringify(previous.size)) {
          patches.push({ op: 'replace', path: ['layers', cursor.id, 'size'], value: cursor.size })
        }
      }
    }
    cursor = cursor.parentId ? edited.layers[cursor.parentId] : undefined
  }
  return patches
}

/**
 * 图层右键菜单配置的下传通道。
 *
 * `layersPanelDefinition` 是**静态对象**、`LayersPanelComponent` 由注册表按类型渲染，
 * 两者都无法直接接收构造参数。因此用 React context 传递插件工厂收到的配置。
 */
const LayerActionsMenuConfigContext = createContext<LayerActionsMenuConfig | undefined>(undefined)

export const layersPanelDefinition: PanelDefinition = {
  id: LAYERS_PANEL_ID,
  title: 'Layers',
  titleKey: 'panel.canvasforge.builtin.layers.title',
  component: LayersPanelInternal as ComponentType<PanelProps>,
  defaultDock: 'right-bottom',
  order: 0,
}

export const LAYERS_PANEL_PLUGIN_ID = 'canvasforge.builtin.layers-panel'

/**
 * 创建图层面板插件。
 *
 * @param options.menu 右键菜单配置：`actions` 白名单 + `visible` 谓词。
 *   缺省渲染全部 16 项且仅按条件置灰（既有行为）。
 */
/**
 * 锁定图标：闭合挂锁。
 *
 * 与可见性图标同规格（14×14、currentColor、1.5px 描边），
 * 这样图层行右侧的一列状态图标看起来是同一套东西。
 */
function LockIcon(): React.ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4.5" y="9" width="11" height="8" />
      <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
    </svg>
  )
}

/**
 * 可见性图标：睁眼 / 闭眼（带斜杠）。
 *
 * 与包内其他图标同规格：20×20、currentColor、1.5px 描边。
 */
function VisibilityIcon({ visible }: { visible: boolean }): React.ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.5 10C3.6 6.2 6.6 4.2 10 4.2s6.4 2 8.5 5.8c-2.1 3.8-5.1 5.8-8.5 5.8S3.6 13.8 1.5 10Z" />
      <circle cx="10" cy="10" r="2.6" />
      {!visible && <path d="M3 17 17 3" />}
    </svg>
  )
}

export function createLayersPanelPlugin(
  options: { readonly menu?: LayerActionsMenuConfig } = {},
): import('../types.js').ReactEditorPlugin {
  const menuConfig = options.menu
  // 配置与定义一起注册：Provider 需要在组件树里，故用一个包装定义承载。
  const definition: PanelDefinition = {
    ...layersPanelDefinition,
    component: ((props: PanelProps) => (
      <LayerActionsMenuConfigContext.Provider value={menuConfig}>
        <LayersPanelInternal {...props} />
      </LayerActionsMenuConfigContext.Provider>
    )) as ComponentType<PanelProps>,
  }
  return {
    id: LAYERS_PANEL_PLUGIN_ID,
    version: '1.1.0',
    setup(context) {
      const unregister = context.registerPanel(definition)
      return unregister
    },
  }
}
