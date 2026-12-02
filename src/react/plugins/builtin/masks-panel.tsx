import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { createAddRasterMaskPatches, createAttachRasterMaskPatches, createRemoveRasterMaskPatches, createSelectionFromMask, createSelectionMaskPatches, createUpdateMaskPatches } from '../../../core/index.js'
import type { DocumentAsset, EditorDocument, LayerMask } from '../../../core/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'
import { useEditor } from '../../editor/editor-context.js'
import { resolveClippingBase } from '../../../core/layers/clipping.js'
import { createToggleClippingPatches, createUnclipPatches, resolveToggleClippingBase } from '../../clipping/clipping-patches.js'
import { SELECTION_TO_MASK_MODES, type SelectionToMaskMode } from '../../selection/selection-mask-operations.js'
import { SELECTION_TO_MASK_OUTPUTS, type SelectionToMaskOutput } from '../../selection/selection-mask-output.js'
import { createCoverageFromPixels, decodeSelectionPixels } from '../../selection/selection-coverage-source.js'
import { combineMaskSourceForPreview, createMaskSourcePayload, MASK_SOURCE_KINDS, maskSourceLabelKey, resizeMaskCoverage, type MaskSourceKind } from '../../mask-source.js'
import type { SelectionRaster } from '../../../core/selection/index.js'
import { coverageToPngDataUrl } from '../../selection/selection-overlay-geometry.js'
import { createMaskSelectionConfirmPayload, resampleDocumentCoverageToLayerSpace } from '../../selection/selection-mask-confirm.js'
import { AssetResolver } from '../../../core/index.js'
import { createProcessorAssetPatches, createProcessorDocumentAsset, createProcessorResultPatches, type GuidedMattingPrompt } from '../../../processor/index.js'
import { HistoryScopeManager, ScopedDraftHistory } from '../../../core/index.js'
import type { HistoryScopeDescriptor } from '../../../core/index.js'
import { useI18n } from '../../../i18n/index.js'
import { ProcessorBoundaryError } from '../../../processor/error-codes.js'
import { MaskCreateSection } from './mask-create-section.js'
import { Switch } from '../../components/switch.js'
import { LocalizedPanelError, ProcessorErrorNotice, processorErrorNotice, type ProcessorErrorNoticeState } from '../../components/processor-error-notice.js'

type RefinementParameters = { smooth: number; feather: number; contrast: number; shiftEdge: number }
let refinementScopeSequence = 0

const PANEL_ID = 'canvasforge.builtin.masks'

/** 细化滑块的字段顺序（label 与无障碍名分别走 `field.*` / `slider.*` key）。 */
const REFINEMENT_FIELDS = ['smooth', 'feather', 'contrast', 'shiftEdge'] as const
type RefinementField = (typeof REFINEMENT_FIELDS)[number]

const REFINEMENT_FIELD_KEYS: Readonly<Record<RefinementField, string>> = {
  smooth: 'panel.canvasforge.builtin.masks.field.smooth',
  feather: 'panel.canvasforge.builtin.masks.field.feather',
  contrast: 'panel.canvasforge.builtin.masks.field.contrast',
  shiftEdge: 'panel.canvasforge.builtin.masks.field.shiftEdge',
}

const REFINEMENT_SLIDER_KEYS: Readonly<Record<RefinementField, string>> = {
  smooth: 'panel.canvasforge.builtin.masks.slider.smooth',
  feather: 'panel.canvasforge.builtin.masks.slider.feather',
  contrast: 'panel.canvasforge.builtin.masks.slider.contrast',
  shiftEdge: 'panel.canvasforge.builtin.masks.slider.shiftEdge',
}

/** 蒙版面板的三个分类。 */
type MaskPanelTab = 'create' | 'refine' | 'attributes'

const MASK_TABS: readonly { id: MaskPanelTab; labelKey: string }[] = [
  { id: 'create', labelKey: 'panel.canvasforge.builtin.masks.tab.create' },
  { id: 'refine', labelKey: 'panel.canvasforge.builtin.masks.tab.refine' },
  { id: 'attributes', labelKey: 'panel.canvasforge.builtin.masks.tab.attributes' },
]

const MASK_TAB_STORAGE_KEY = 'canvasforge.editor.masks.tab'

/** 读上次选的分类；存储不可用或值非法时回到"生成"。 */
function readMaskTab(): MaskPanelTab {
  try {
    const stored = globalThis.localStorage?.getItem(MASK_TAB_STORAGE_KEY)
    return MASK_TABS.some((tab) => tab.id === stored) ? (stored as MaskPanelTab) : 'create'
  } catch {
    return 'create'
  }
}

function writeMaskTab(tab: MaskPanelTab): void {
  try {
    globalThis.localStorage?.setItem(MASK_TAB_STORAGE_KEY, tab)
  } catch {
    // 隐私模式下记不住分类不影响使用。
  }
}

function MasksPanel(_: PanelProps): React.ReactNode {
  const { t } = useI18n()
  const { document, getCurrentDocument, selection, pixelSelection, setPixelSelection, selectionDraft, applyPatches, selectionCommands, beginInteraction, appendInteractionPatches, commitInteraction, cancelInteraction, hasOpenInteraction, engine } = useEditor()
  const { processor } = useEditor()
  const [processing, setProcessing] = useState(false)
  // 手动切换并记住上次选择：面板高度稳定，不随图层状态自己跳。
  const [activeTab, setActiveTab] = useState<MaskPanelTab>(() => readMaskTab())
  /** 上传图片作为蒙版：AI 生成的 mask 往往就是一张 PNG，需要原样贴到图层上。 */
  const [maskUploadBusy, setMaskUploadBusy] = useState(false)
  const maskUploadRef = useRef<HTMLInputElement | null>(null)
  const [processorError, setProcessorError] = useState<ProcessorErrorNoticeState | null>(null)
  const [refinementDraft, setRefinementDraft] = useState({ smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 })
  const scopeManagerRef = useRef<HistoryScopeManager | null>(null)
  if (!scopeManagerRef.current) scopeManagerRef.current = new HistoryScopeManager()
  const refinementHistoryRef = useRef<ScopedDraftHistory<RefinementParameters> | null>(null)
  const [refinementScope, setRefinementScope] = useState<{ scopeId: string; sessionRevision: number } | null>(null)
  const [solidKeyColor, setSolidKeyColor] = useState('#ffffff')
  const [solidKeyThreshold, setSolidKeyThreshold] = useState(48)
  const [solidKeySoftness, setSolidKeySoftness] = useState(24)
  const [decontaminateColor, setDecontaminateColor] = useState('#ffffff')
  const [decontaminateStrength, setDecontaminateStrength] = useState(1)
  const [guidedRoi, setGuidedRoi] = useState({ x: 0, y: 0, width: 0, height: 0 })
  const [guidedPromptKind, setGuidedPromptKind] = useState<'foreground' | 'background'>('foreground')
  const [guidedPromptX, setGuidedPromptX] = useState(0)
  const [guidedPromptY, setGuidedPromptY] = useState(0)
  const [guidedPrompts, setGuidedPrompts] = useState<readonly GuidedMattingPrompt[]>([])
  const [previewActive, setPreviewActive] = useState(false)
  const previewUrlRef = useRef<string | null>(null)
  const previewLayerIdRef = useRef<string | null>(null)
  const previewRequestRef = useRef(0)
  const layerId = selection[0]
  const layer = layerId ? document.layers[layerId] : undefined

  const runProcessorAction = useCallback(async (action: () => Promise<unknown>) => {
    setProcessorError(null)
    try {
      await action()
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setProcessorError(processorErrorNotice(error))
    }
  }, [])

  const clearRefinementPreview = useCallback(() => {
    previewRequestRef.current += 1
    if (previewLayerIdRef.current) engine?.setLayerMaskPreviewSource?.(previewLayerIdRef.current, null)
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = null
    previewLayerIdRef.current = null
    setPreviewActive(false)
  }, [engine])

  const closeRefinementSession = useCallback(() => {
    const active = refinementHistoryRef.current
    if (active) {
      try { scopeManagerRef.current?.close(active.scopeId) } catch { /* already closed */ }
      refinementHistoryRef.current = null
    }
    setRefinementScope(null)
  }, [])

  const cancelRefinementSession = useCallback(() => {
    closeRefinementSession()
    setRefinementDraft(layer?.mask?.refinement ?? { smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 })
    clearRefinementPreview()
  }, [clearRefinementPreview, closeRefinementSession, layer?.mask?.refinement])

  const startRefinementSession = useCallback(() => {
    if (!layer || layer.type !== 'image' || !layer.mask?.assetId || refinementHistoryRef.current) return
    const scopeId = `${document.id}:${layer.id}:mask-refine:${++refinementScopeSequence}`
    const descriptor: HistoryScopeDescriptor = {
      scopeId,
      kind: 'mask',
      documentId: document.id,
      targetLayerId: layer.id,
      targetMaskId: layer.mask.id,
      baseRevision: document.assets[layer.mask.assetId]?.checksum ?? layer.mask.assetId,
    }
    scopeManagerRef.current!.open(descriptor)
    const initial = layer.mask.refinement ?? { smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 }
    refinementHistoryRef.current = new ScopedDraftHistory(scopeManagerRef.current!, scopeId, initial, refinementParametersEqual)
    setRefinementDraft(initial)
    setRefinementScope({ scopeId, sessionRevision: 0 })
    setProcessorError(null)
  }, [document.assets, document.id, layer])

  const updateRefinement = useCallback((field: keyof RefinementParameters, value: number) => {
    const next = { ...refinementDraft, [field]: value }
    const history = refinementHistoryRef.current
    if (history) {
      history.update(next, `Adjust ${field}`)
      setRefinementScope({ scopeId: history.scopeId, sessionRevision: scopeManagerRef.current!.get(history.scopeId).sessionRevision })
    }
    setRefinementDraft(next)
    clearRefinementPreview()
  }, [clearRefinementPreview, refinementDraft])

  const undoRefinement = useCallback(() => {
    const history = refinementHistoryRef.current
    if (!history) return
    setRefinementDraft(history.undo())
    setRefinementScope({ scopeId: history.scopeId, sessionRevision: scopeManagerRef.current!.get(history.scopeId).sessionRevision })
    clearRefinementPreview()
  }, [clearRefinementPreview])

  const redoRefinement = useCallback(() => {
    const history = refinementHistoryRef.current
    if (!history) return
    setRefinementDraft(history.redo())
    setRefinementScope({ scopeId: history.scopeId, sessionRevision: scopeManagerRef.current!.get(history.scopeId).sessionRevision })
    clearRefinementPreview()
  }, [clearRefinementPreview])

  useEffect(() => clearRefinementPreview, [clearRefinementPreview, layer?.id])

  const [clippingError, setClippingError] = useState<string | null>(null)
  const clippingResolution = layer ? resolveClippingBase(document, layer.id) : { enabled: false } as const
  const clippingBase = clippingResolution.baseLayerId ? document.layers[clippingResolution.baseLayerId] : undefined
  const clippingEnableBase = layer ? resolveToggleClippingBase(document, layer.id) : { error: 'CLIPPING_LAYER_MISSING' as const }
  const toggleClipping = useCallback(() => {
    if (!layer) return
    const result = createToggleClippingPatches(document, layer.id)
    if (result.error) { setClippingError(result.error); return }
    setClippingError(null)
    void applyPatches(result.patches, layer.clipping?.enabled ? 'Remove clipping mask' : 'Clip layer to base')
  }, [applyPatches, document, layer])

  const removeClipping = useCallback(() => {
    if (!layer) return
    const patches = createUnclipPatches(document, layer.id)
    if (patches.length === 0) return
    setClippingError(null)
    void applyPatches(patches, 'Remove clipping mask')
  }, [applyPatches, document, layer])

  const addMask = useCallback(() => {
    if (!layer) return
    const result = createAddRasterMaskPatches(document, layer.id)
    if (result.patches.length > 0) void applyPatches(result.patches, 'Add raster mask')
  }, [applyPatches, document, layer])

  const removeMask = useCallback(() => {
    if (!layer) return
    const patches = createRemoveRasterMaskPatches(document, layer.id)
    if (patches.length > 0) void applyPatches(patches, 'Remove raster mask')
  }, [applyPatches, document, layer])

  const updateMask = useCallback((field: 'enabled' | 'inverted', value: boolean) => {
    if (!layer?.mask) return
    const result = createUpdateMaskPatches(document, layer.id, { [field]: value })
    if (result.patches.length > 0) void applyPatches(result.patches, `Update mask ${field}`)
  }, [applyPatches, document, layer])

  useEffect(() => () => closeRefinementSession(), [closeRefinementSession])

  useEffect(() => {
    setRefinementDraft(layer?.mask?.refinement ?? { smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 })
    closeRefinementSession()
    clearRefinementPreview()
  }, [clearRefinementPreview, closeRefinementSession, document.id, layer?.type === 'image' ? layer.assetId : undefined, layer?.id, layer?.mask?.assetId, layer?.mask?.refinement])

  useEffect(() => {
    if (layer?.type !== 'image') return
    setGuidedRoi({ x: 0, y: 0, width: layer.size.width, height: layer.size.height })
    setGuidedPrompts([])
  }, [layer?.id, layer?.type, layer?.size.height, layer?.size.width])

  /**
   * Selection → Mask（SEL-DOC-01）：选区是**文档级**的，转成图层蒙版必须显式指定目标图层
   * （用当前选中的单个图层；没有选中时按钮禁用并提示）。
   */
  // CUT-06：Selection→Mask 模式化（无蒙版=新建；有蒙版=替换/相加/相减/相交）。
  const [selectionToMaskMode, setSelectionToMaskMode] = useState<SelectionToMaskMode>('new')
  // SELECT-MASK-OUTPUT-01：输出策略（落点）与烘焙/保留复选。
  const [selectionToMaskOutput, setSelectionToMaskOutput] = useState<SelectionToMaskOutput>('current-layer')
  const [selectionBakeMask, setSelectionBakeMask] = useState(true)
  const [selectionKeepOriginalMask, setSelectionKeepOriginalMask] = useState(false)
  const [maskSourceKind, setMaskSourceKind] = useState<MaskSourceKind>('selection')
  const [maskFeather, setMaskFeather] = useState(0)
  const [maskSourcePreviewUrl, setMaskSourcePreviewUrl] = useState<string | null>(null)
  const [maskSourcePreviewCoverage, setMaskSourcePreviewCoverage] = useState<SelectionRaster | null>(null)
  const [maskSourceStatus, setMaskSourceStatus] = useState<string | null>(null)
  const [maskSourceError, setMaskSourceError] = useState<string | null>(null)
  const [maskSourceBusy, setMaskSourceBusy] = useState(false)
  const maskSourceRequestRef = useRef(0)
  useEffect(() => {
    if (layer?.mask) {
      if (selectionToMaskMode === 'new') setSelectionToMaskMode('replace')
    } else if (selectionToMaskMode !== 'new') {
      setSelectionToMaskMode('new')
    }
  }, [layer?.mask, selectionToMaskMode])
  const selectionToMask = useCallback(async () => {
    await selectionCommands.selectionToMaskOutput(selectionToMaskOutput, {
      mode: selectionToMaskMode,
      bakeMask: selectionBakeMask,
      keepOriginalMask: selectionKeepOriginalMask,
    })
  }, [selectionBakeMask, selectionCommands, selectionKeepOriginalMask, selectionToMaskMode, selectionToMaskOutput])

  /**
   * Mask → Selection（SEL-DOC-01）：结果保存为**文档级**选区（只有 definition，不含 sourceLayerId）。
   * 遮罩资产仍在文档里，因此可作为后续 Marquee 的 base（尺寸不是文档尺寸时会被忽略）。
   */
  const maskToSelection = useCallback(async () => {
    await selectionCommands.maskToSelection()
  }, [selectionCommands])

  const resolveLayerSource = useCallback(async () => {
    if (!layer || layer.type !== 'image') return undefined
    const asset = document.assets[layer.assetId]
    if (!asset) return undefined
    const resolved = await new AssetResolver().resolve(asset)
    return {
      asset,
      source: {
        assetId: asset.id,
        blob: resolved.blob,
        width: asset.width ?? layer.size.width,
        height: asset.height ?? layer.size.height,
        mimeType: asset.mimeType,
      },
    }
  }, [document.assets, layer])

  const revokeMaskSourcePreview = useCallback(() => {
    maskSourceRequestRef.current += 1
    setMaskSourcePreviewUrl((current) => { if (current) URL.revokeObjectURL(current); return null })
    setMaskSourcePreviewCoverage(null)
  }, [])

  useEffect(() => () => { if (maskSourcePreviewUrl) URL.revokeObjectURL(maskSourcePreviewUrl) }, [maskSourcePreviewUrl])

  const loadCoverageFromBlob = useCallback(async (blob: Blob, width: number, height: number): Promise<SelectionRaster> => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = Math.max(1, width)
    canvas.height = Math.max(1, height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('MASK_SOURCE_CANVAS_UNAVAILABLE')
    let bitmap: ImageBitmap | undefined
    let image: HTMLImageElement | undefined
    try {
      try { bitmap = await createImageBitmap(blob) } catch { /* SVG may need the Image decoder */ }
      if (bitmap) {
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      } else {
        const url = URL.createObjectURL(blob)
        try {
          image = new globalThis.Image()
          image.src = url
          await image.decode()
          context.drawImage(image, 0, 0, canvas.width, canvas.height)
        } finally {
          URL.revokeObjectURL(url)
        }
      }
      return createCoverageFromPixels(context.getImageData(0, 0, canvas.width, canvas.height), { mode: 'luminance' })
    } finally {
      bitmap?.close?.()
    }
  }, [])

  const currentSelectionCoverage = useCallback(async (width: number, height: number): Promise<SelectionRaster | undefined> => {
    if (selectionDraft.coverage) return resizeMaskCoverage(selectionDraft.coverage, width, height)
    const definition = pixelSelection?.definition
    if (!definition || definition.kind !== 'raster') return undefined
    const asset = document.assets[definition.assetId]
    if (!asset) return undefined
    const resolved = await new AssetResolver().resolve(asset)
    if (!resolved.blob) return undefined
    const pixels = await decodeSelectionPixels(resolved.blob)
    return resizeMaskCoverage(createCoverageFromPixels(pixels, { mode: 'luminance' }), width, height)
  }, [document.assets, pixelSelection?.definition, selectionDraft.coverage])

  const maskSourceTarget = useCallback(() => {
    if (!layer || layer.type !== 'image') return undefined
    const assetId = layer.mask?.assetId ?? layer.assetId
    const asset = document.assets[assetId]
    if (!asset) return undefined
    return { assetId, width: asset.width ?? layer.size.width, height: asset.height ?? layer.size.height }
  }, [document.assets, layer])

  const readMaskSourceCoverage = useCallback(async (): Promise<{ coverage: SelectionRaster; existing?: SelectionRaster } | { error: string }> => {
    const target = maskSourceTarget()
    if (!target) return { error: 'MISSING_LAYER' }
    let coverage: SelectionRaster | undefined
    if (maskSourceKind === 'selection') {
      coverage = await currentSelectionCoverage(target.width, target.height)
      if (!coverage) return { error: 'EMPTY_SELECTION' }
    } else if (maskSourceKind === 'layer') {
      const resolved = await resolveLayerSource()
      if (!resolved) return { error: 'MISSING_ASSET' }
      coverage = await loadCoverageFromBlob(resolved.source.blob, target.width, target.height)
    } else {
      if (!engine) return { error: 'ENGINE_UNAVAILABLE' }
      const blob = await engine.export({ format: 'image/png' })
      coverage = await loadCoverageFromBlob(blob, target.width, target.height)
    }
    let existing: SelectionRaster | undefined
    if (layer?.mask?.assetId) {
      const maskAsset = document.assets[layer.mask.assetId]
      if (maskAsset) {
        const resolvedMask = await new AssetResolver().resolve(maskAsset)
        if (resolvedMask.blob) existing = await loadCoverageFromBlob(resolvedMask.blob, target.width, target.height)
      }
    }
    return { coverage, ...(existing ? { existing } : {}) }
  }, [currentSelectionCoverage, document.assets, engine, layer?.mask?.assetId, loadCoverageFromBlob, maskSourceKind, maskSourceTarget, resolveLayerSource])

  const previewMaskFromSource = useCallback(async () => {
    if (!layer || layer.type !== 'image' || maskSourceBusy) return
    const request = ++maskSourceRequestRef.current
    setMaskSourceBusy(true)
    setMaskSourceError(null)
    setMaskSourceStatus(null)
    try {
      const read = await readMaskSourceCoverage()
      if (request !== maskSourceRequestRef.current) return
      if ('error' in read) { setMaskSourceError(read.error); return }
      const combined = combineMaskSourceForPreview({ source: read.coverage, ...(read.existing ? { existing: read.existing } : {}), mode: selectionToMaskMode, featherPx: maskFeather })
      if (request !== maskSourceRequestRef.current) return
      if (combined.error) { setMaskSourceError(combined.error); return }
      setMaskSourcePreviewCoverage(combined.coverage)
      setMaskSourcePreviewUrl((current) => { if (current) URL.revokeObjectURL(current); return URL.createObjectURL(new Blob([coverageToPngDataUrl(combined.coverage)], { type: 'image/png' })) })
    } catch (error) {
      if (request === maskSourceRequestRef.current) setMaskSourceError(error instanceof Error ? error.message : 'PREVIEW_FAILED')
    } finally {
      if (request === maskSourceRequestRef.current) setMaskSourceBusy(false)
    }
  }, [layer, maskFeather, maskSourceBusy, readMaskSourceCoverage, selectionToMaskMode])

  const applyMaskFromSource = useCallback(async () => {
    if (!layer || layer.type !== 'image' || maskSourceBusy || !maskSourcePreviewCoverage) return
    const request = ++maskSourceRequestRef.current
    setMaskSourceBusy(true)
    setMaskSourceError(null)
    try {
      const read = await readMaskSourceCoverage()
      if (request !== maskSourceRequestRef.current) return
      if ('error' in read) { setMaskSourceError(read.error); return }
      const payload = createMaskSourcePayload({
        document, layerId: layer.id, source: read.coverage, existingMaskCoverage: read.existing,
        mode: selectionToMaskMode, featherPx: maskFeather, encode: coverageToPngDataUrl,
      })
      if (payload.error || payload.maskPatches.length === 0) { setMaskSourceError(payload.error ?? 'PATCH_FAILED'); return }
      const current = getCurrentDocument()
      if (current.id !== document.id || current.layers[layer.id]?.type !== 'image') { setMaskSourceError('TARGET_CHANGED'); return }
      await applyPatches([payload.assetPatch, ...payload.maskPatches], `Mask from ${maskSourceKind}`)
      setMaskSourceStatus(t('panel.canvasforge.builtin.masks.source.applied'))
      setMaskSourcePreviewUrl((currentUrl) => { if (currentUrl) URL.revokeObjectURL(currentUrl); return null })
      setMaskSourcePreviewCoverage(null)
    } catch (error) {
      if (request === maskSourceRequestRef.current) setMaskSourceError(error instanceof Error ? error.message : 'APPLY_FAILED')
    } finally {
      if (request === maskSourceRequestRef.current) setMaskSourceBusy(false)
    }
  }, [applyPatches, document, getCurrentDocument, layer, maskFeather, maskSourceBusy, maskSourcePreviewCoverage, maskSourceKind, readMaskSourceCoverage, selectionToMaskMode, t])

  useEffect(() => {
    maskSourceRequestRef.current += 1
    setMaskSourceError(null)
    setMaskSourceStatus(null)
    setMaskSourcePreviewCoverage(null)
    setMaskSourcePreviewUrl((current) => { if (current) URL.revokeObjectURL(current); return null })
  }, [document.id, layer?.id, layer?.mask?.assetId, maskSourceKind, selectionToMaskMode, maskFeather])


  const applySolidKey = useCallback(async () => {
    if (!processor || !layer || layer.type !== 'image' || layer.mask || !processor.capabilities.has('solid-key') || processing) return
    setProcessing(true)
    try {
      await processor.initialize()
      const resolved = await resolveLayerSource()
      if (!resolved) return
      const result = await processor.solidKey({
        source: resolved.source,
        backgroundColor: solidKeyColor,
        threshold: solidKeyThreshold,
        softness: solidKeySoftness,
      })
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, undefined, true)
      const maskAsset = await createProcessorDocumentAsset(`${layer.id}:solid-key:${result.assetId}`, result)
      const currentDocument = getCurrentDocument()
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, undefined, true)
      const attachment = createAttachRasterMaskPatches(currentDocument, layer.id, {
        asset: maskAsset,
        sourceRevision: resolved.asset.checksum ?? '',
        origin: 'human',
        algorithm: 'solid-key-v1',
      })
      if (attachment.error) throw new ProcessorBoundaryError('document-invalid', attachment.error)
      await applyPatches(attachment.patches, 'Apply solid key mask')
    } finally {
      setProcessing(false)
    }
  }, [applyPatches, document, getCurrentDocument, layer, processing, processor, resolveLayerSource, solidKeyColor, solidKeySoftness, solidKeyThreshold])


  /**
   * 上传本地图片作为蒙版。
   *
   * AI 生成的 mask（或任何灰度图）应当能直接贴到图层上，而不是只能用纯色填充。
   * 图片按**图层的资产尺寸**铺满重绘：蒙版像素空间由资产尺寸决定，尺寸对不上
   * 会让蒙版与画面错位。灰度映射沿用 luminance 语义——白=保留，黑=擦除。
   */
  const uploadMaskImage = useCallback(async (file: File) => {
    if (!layer || layer.type !== 'image' || maskUploadBusy) return
    const documentAtStart = getCurrentDocument()
    setMaskUploadBusy(true)
    try {
      const bitmap = await createImageBitmap(file)
      const sourceSize = documentAtStart.assets[layer.assetId]
      const width = Math.max(1, Math.round(sourceSize?.width ?? layer.size.width))
      const height = Math.max(1, Math.round(sourceSize?.height ?? layer.size.height))
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('mask upload: 2d context unavailable')
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, width, height)
      bitmap.close?.()
      const dataUrl = canvas.toDataURL('image/png')
      const assetId = `${layer.id}:mask-upload:${Date.now()}`
      const currentDocument = getCurrentDocument()
      const sourceAsset = currentDocument.assets[layer.assetId]
      if (!sourceAsset) throw new ProcessorBoundaryError('document-invalid', 'layer asset missing')
      /*
       * 守卫：只要求源资产没变，不要求"没有蒙版"。
       *
       * 上传遮罩图的目的常常就是**替换**已有蒙版（AI 重新生成一张）。之前传了
       * expectNoMask=true，已有蒙版的图层一律被判为"目标已变化"而静默丢弃。
       */
      assertFreshImageTarget(getCurrentDocument, documentAtStart.id, layer.id, sourceAsset)
      const maskAssetUpload = {
        id: assetId,
        kind: 'image' as const,
        mimeType: 'image/png' as const,
        source: { kind: 'data' as const, data: dataUrl },
        width,
        height,
      }
      /*
       * 已有蒙版时走"替换"，没有才用"附加"。
       *
       * createAttachRasterMaskPatches 明确拒绝已有蒙版的图层（'Layer already has a mask'），
       * 而上传遮罩图最常见的场景就是覆盖掉上一张 AI 结果。替换只换资产引用，
       * 保留原有的 enabled/inverted 等开关状态。
       */
      const existingMask = currentDocument.layers[layer.id]?.mask
      const patches: DocumentPatch[] = existingMask
        ? [
            { op: 'add', path: ['assets', assetId], value: maskAssetUpload },
            {
              op: 'replace',
              path: ['layers', layer.id, 'mask'],
              value: {
                ...existingMask,
                assetId,
                revision: {
                  id: assetId,
                  origin: existingMask.revision?.origin ?? 'human',
                  sourceRevision: sourceAsset.checksum ?? '',
                  algorithm: 'upload-v1',
                },
              },
            },
          ]
        : (() => {
            const attachment = createAttachRasterMaskPatches(currentDocument, layer.id, {
              asset: maskAssetUpload,
              sourceRevision: sourceAsset.checksum ?? '',
              origin: 'human',
              algorithm: 'upload-v1',
            })
            if (attachment.error) throw new ProcessorBoundaryError('document-invalid', attachment.error)
            return attachment.patches
          })()
      await applyPatches(patches, 'Apply uploaded mask')
    } catch {
      // 上传失败时不吞掉用户操作：交给外层错误边界显示（与其它处理器路径一致）。
    } finally {
      setMaskUploadBusy(false)
    }
  }, [applyPatches, getCurrentDocument, layer, maskUploadBusy])

  const applyDecontaminate = useCallback(async () => {
    if (!processor || !layer || layer.type !== 'image' || !layer.mask?.assetId || !processor.capabilities.has('decontaminate-color') || processing) return
    const maskAsset = document.assets[layer.mask.assetId]
    if (!maskAsset) return
    setProcessing(true)
    try {
      await processor.initialize()
      const resolved = await resolveLayerSource()
      if (!resolved) return
      const resolvedMask = await new AssetResolver().resolve(maskAsset)
      const result = await processor.decontaminateColor({
        source: resolved.source,
        mask: {
          assetId: maskAsset.id,
          blob: resolvedMask.blob,
          width: maskAsset.width ?? resolved.source.width,
          height: maskAsset.height ?? resolved.source.height,
          mimeType: maskAsset.mimeType,
        },
        backgroundColor: decontaminateColor,
        strength: decontaminateStrength,
      })
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, { id: maskAsset.id, asset: maskAsset, state: layer.mask })
      const currentDocument = getCurrentDocument()
      const patches = await createProcessorResultPatches(currentDocument, layer.id, result, {
        assetId: `${layer.id}:decontaminated:${result.assetId}`,
      })
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, { id: maskAsset.id, asset: maskAsset, state: layer.mask })
      await applyPatches(patches.patches, 'Decontaminate edge color')
    } finally {
      setProcessing(false)
    }
  }, [applyPatches, decontaminateColor, decontaminateStrength, document, getCurrentDocument, layer, processing, processor, resolveLayerSource])

  const applyGuidedMatte = useCallback(async () => {
    if (!processor || !layer || layer.type !== 'image' || !layer.mask?.assetId || !processor.capabilities.has('guided-matting') || processing) return
    const maskAsset = document.assets[layer.mask.assetId]
    if (!maskAsset) return
    setProcessing(true)
    try {
      await processor.initialize()
      const resolved = await resolveLayerSource()
      if (!resolved) return
      const resolvedMask = await new AssetResolver().resolve(maskAsset)
      const result = await processor.guidedMatting({
        source: resolved.source,
        mask: {
          assetId: maskAsset.id,
          blob: resolvedMask.blob,
          width: maskAsset.width ?? resolved.source.width,
          height: maskAsset.height ?? resolved.source.height,
          mimeType: maskAsset.mimeType,
        },
        roi: {
          x: guidedRoi.x,
          y: guidedRoi.y,
          width: guidedRoi.width || resolved.source.width,
          height: guidedRoi.height || resolved.source.height,
        },
        prompts: guidedPrompts,
        mode: 'matte',
        unknownBandRadius: 4,
      })
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, { id: maskAsset.id, asset: maskAsset, state: layer.mask })
      const patches = await createProcessorAssetPatches(maskAsset.id, result)
      assertFreshImageTarget(getCurrentDocument, document.id, layer.id, resolved.asset, { id: maskAsset.id, asset: maskAsset, state: layer.mask })
      await applyPatches(patches, 'Apply guided matte')
    } finally {
      setProcessing(false)
    }
  }, [applyPatches, document.id, document.assets, getCurrentDocument, guidedPrompts, guidedRoi, layer, processing, processor, resolveLayerSource])

  const addGuidedPointPrompt = useCallback(() => {
    setGuidedPrompts((current) => [...current, {
      kind: guidedPromptKind,
      geometry: { kind: 'point', x: guidedPromptX, y: guidedPromptY },
    }])
  }, [guidedPromptKind, guidedPromptX, guidedPromptY])

  const processRefinement = useCallback(async () => {
    const history = refinementHistoryRef.current
    if (!processor || !layer?.mask?.assetId || !history || !processor.capabilities.has('mask-refine') || processing) return
    const scopeToken = { scopeId: history.scopeId, sessionRevision: scopeManagerRef.current!.get(history.scopeId).sessionRevision }
    const isScopeCurrent = () => scopeManagerRef.current!.isCurrent(scopeToken.scopeId, scopeToken.sessionRevision, document.id)
    const asset = document.assets[layer.mask.assetId]
    if (!asset) return
    setProcessing(true)
    try {
      await processor.initialize()
      const resolved = await new AssetResolver().resolve(asset)
      if (!isScopeCurrent()) throw abortError('Mask refinement session changed')
      const result = await processor.refineMask({
        source: {
          assetId: asset.id,
          blob: resolved.blob,
          width: asset.width ?? layer.size.width,
          height: asset.height ?? layer.size.height,
          mimeType: asset.mimeType,
        },
        refinement: refinementDraft,
      })
      if (!isScopeCurrent()) throw abortError('Mask refinement session changed')
      const currentDocument = getCurrentDocument()
      const currentLayer = currentDocument.id === document.id ? currentDocument.layers[layer.id] : undefined
      if (currentLayer?.type !== 'image' || currentLayer.mask?.assetId !== asset.id || currentDocument.assets[asset.id] !== asset) {
        throw new ProcessorBoundaryError('target-changed', 'Mask changed while refinement was running; result was discarded')
      }
      return { asset, result, scopeToken }
    } finally {
      setProcessing(false)
    }
  }, [document.assets, document.id, getCurrentDocument, layer, processing, processor, refinementDraft])

  const previewRefinement = useCallback(async () => {
    const request = ++previewRequestRef.current
    const processed = await processRefinement()
    if (!processed || request !== previewRequestRef.current || !layer) return
    clearRefinementPreview()
    const url = URL.createObjectURL(processed.result.blob)
    previewUrlRef.current = url
    previewLayerIdRef.current = layer.id
    engine?.setLayerMaskPreviewSource?.(layer.id, url)
    setPreviewActive(true)
  }, [clearRefinementPreview, engine, layer, processRefinement])

  const applyRefinement = useCallback(async () => {
    if (!processor || !layer?.mask?.assetId || !processor.capabilities.has('mask-refine') || processing) return
    const processed = await processRefinement()
    if (!processed) return
    const patches = await createProcessorAssetPatches(processed.asset.id, processed.result)
    if (!scopeManagerRef.current!.isCurrent(processed.scopeToken.scopeId, processed.scopeToken.sessionRevision, document.id)) {
      throw abortError('Mask refinement session changed before confirmation')
    }
    const currentDocument = getCurrentDocument()
    const currentLayer = currentDocument.id === document.id ? currentDocument.layers[layer.id] : undefined
    if (currentLayer?.type !== 'image' || currentLayer.mask?.assetId !== processed.asset.id || currentDocument.assets[processed.asset.id] !== processed.asset) {
      throw new ProcessorBoundaryError('target-changed', 'Mask changed before refinement could be committed; result was discarded')
    }
    const refinementPatches = createUpdateMaskPatches(currentDocument, layer.id, { refinement: refinementDraft }).patches
    const applied = [...patches, ...refinementPatches]
    // 细化会话**自开自管**它自己的交互事务，绝不"清场"提交别人的交互。
    //
    // 旧实现在这里写 `try { await commitInteraction() } catch {}`：没有事务时吞掉
    // `No transaction is open`（那是预期情况），但真有别人的事务开着时会**静默把它提交掉**，
    // 而且 `catch {}` 连真实的提交失败也一并吞掉（Codex Review P2-1）。
    //
    // 不变量：下面这个判断与 `beginInteraction(...)` 之间**没有 await**，因此
    //   - 判断通过 ⇒ 此刻没有事务开着，随后的 `beginInteraction` 必定成功、并且那笔事务**就是我们的**；
    //   - 判断为真 ⇒ 有别人的交互在途：明确拒绝接手（本地化提示 + 中止本次确认、不留半笔），
    //     而不是把它提交掉（提交会把在途手势的补丁提前落进 History）。
    if (hasOpenInteraction()) {
      // 面板级状态冲突：带自己的 i18n key，**不是**处理器错误码（不混进 PROCESSOR_ERROR_CODES）。
      throw new LocalizedPanelError('panel.canvasforge.builtin.masks.error.interactionBusy')
    }
    const interactionId = beginInteraction('细化遮罩边缘')
    if (interactionId === undefined) {
      await applyPatches(applied, 'Apply mask edge refinement')
    } else {
      try {
        await appendInteractionPatches(applied)
        await commitInteraction()
      } catch (error) {
        // 失败不留半笔：只回滚**我们自己的**那笔事务（不变量：此时它仍开着），随后原样上抛。
        // 绝不盲 `cancelInteraction()` —— 事务已提交/关闭时那样只会用 `No transaction is open`
        // 掩盖真实错误。
        if (hasOpenInteraction()) await cancelInteraction()
        throw error
      }
    }
    clearRefinementPreview()
    closeRefinementSession()
  }, [appendInteractionPatches, applyPatches, beginInteraction, cancelInteraction, clearRefinementPreview, closeRefinementSession, commitInteraction, document.id, getCurrentDocument, hasOpenInteraction, layer, processRefinement, processor, processing, refinementDraft, t])

  if (!layer) return <div className="canvasforge-properties-panel canvasforge-masks-panel"><p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.masks.empty')}</p></div>

  return (
    <div className="canvasforge-properties-panel canvasforge-masks-panel" data-canvasforge-region="masks-panel" data-mask-asset-id={layer.type === 'image' ? layer.mask?.assetId : undefined} data-mask-asset-mime={layer.type === 'image' && layer.mask?.assetId ? document.assets[layer.mask.assetId]?.mimeType : undefined} data-mask-mode={layer.type === 'image' ? layer.mask?.mode : undefined}>
      {processorError && <ProcessorErrorNotice notice={processorError} />}
      <div className="canvasforge-segment canvasforge-mask-tabs" role="tablist" data-canvasforge-mask-tabs>
        {MASK_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            data-active={activeTab === tab.id}
            data-canvasforge-mask-tab={tab.id}
            onClick={() => {
              setActiveTab(tab.id)
              writeMaskTab(tab.id)
            }}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>
      <section className="canvasforge-properties-section">
        {activeTab === 'attributes' && (
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.mask')}</h3>
        )}
        {/*
          剪贴蒙版已移出蒙版面板。
          它作用于"图层与图层"的关系，与遮罩本身无关；放在这里会让人以为它是遮罩的一种。
          入口改到图层右键菜单（蒙版仍然是图层属性，但裁剪是图层关系）。
        */}
{layer.mask?.sourceLayerId && (
          <div className="canvasforge-property-row" data-canvasforge-vector-mask-source={layer.mask.sourceLayerId}>
            <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.vectorSource')}</label>
            <span className="canvasforge-property-input">
              {document.layers[layer.mask.sourceLayerId]?.name ?? layer.mask.sourceLayerId}
              {' · '}
              {layer.mask.id}
            </span>
          </div>
        )}
<div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.raster')}</label>
          {layer.mask
            ? <button type="button" className="canvasforge-property-input" onClick={removeMask}>{t('panel.canvasforge.builtin.masks.action.remove')}</button>
            : <button type="button" className="canvasforge-property-input" onClick={addMask}>{t('panel.canvasforge.builtin.masks.action.addMask')}</button>}
        </div>
        {activeTab === 'create' && (
          <MaskCreateSection
            hasMask={Boolean(layer.mask)}
            processing={processing}
            canSolidKey={Boolean(processor?.capabilities.has('solid-key'))}
            solidKeyColor={solidKeyColor}
            solidKeyThreshold={solidKeyThreshold}
            solidKeySoftness={solidKeySoftness}
            onSolidKeyColorChange={setSolidKeyColor}
            onSolidKeyThresholdChange={setSolidKeyThreshold}
            onSolidKeySoftnessChange={setSolidKeySoftness}
            onApplySolidKey={() => { void runProcessorAction(applySolidKey) }}
            uploadBusy={maskUploadBusy}
            onUploadFile={(file) => { void uploadMaskImage(file) }}
          />
        )}
        {activeTab === 'refine' && layer.type === 'image' && layer.mask && (
          <>
            <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.guidedMatting')}</h3>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.roiXY')}</label>
              <input className="canvasforge-number-input" type="number" value={guidedRoi.x} onChange={(event) => setGuidedRoi((current) => ({ ...current, x: Number(event.target.value) }))} />
              <input className="canvasforge-number-input" type="number" value={guidedRoi.y} onChange={(event) => setGuidedRoi((current) => ({ ...current, y: Number(event.target.value) }))} />
            </div>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.roiWH')}</label>
              <input className="canvasforge-number-input" type="number" min={1} value={guidedRoi.width} onChange={(event) => setGuidedRoi((current) => ({ ...current, width: Number(event.target.value) }))} />
              <input className="canvasforge-number-input" type="number" min={1} value={guidedRoi.height} onChange={(event) => setGuidedRoi((current) => ({ ...current, height: Number(event.target.value) }))} />
            </div>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.prompt')}</label>
              <select className="canvasforge-property-input" value={guidedPromptKind} onChange={(event) => setGuidedPromptKind(event.target.value as 'foreground' | 'background')}>
                <option value="foreground">{t('panel.canvasforge.builtin.masks.field.foreground')}</option>
                <option value="background">{t('panel.canvasforge.builtin.masks.field.background')}</option>
              </select>
            </div>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.pointXY')}</label>
              <input className="canvasforge-number-input" type="number" value={guidedPromptX} onChange={(event) => setGuidedPromptX(Number(event.target.value))} />
              <input className="canvasforge-number-input" type="number" value={guidedPromptY} onChange={(event) => setGuidedPromptY(Number(event.target.value))} />
              <button type="button" onClick={addGuidedPointPrompt}>{t('panel.canvasforge.builtin.masks.field.add')}</button>
            </div>
            {guidedPrompts.length > 0 && (
              <div className="canvasforge-property-actions">
                {guidedPrompts.map((prompt, index) => (
                  <button key={`${prompt.kind}-${index}`} type="button" onClick={() => setGuidedPrompts((current) => current.filter((_, promptIndex) => promptIndex !== index))}>
                    {prompt.kind} {prompt.geometry.kind === 'point' ? `${prompt.geometry.x}, ${prompt.geometry.y}` : prompt.geometry.kind}
                  </button>
                ))}
              </div>
            )}
            <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.decontaminate')}</h3>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.background')}</label>
              <input type="color" value={decontaminateColor} onChange={(event) => setDecontaminateColor(event.target.value)} />
            </div>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.strength')}</label>
              <input className="canvasforge-number-input" type="number" min={0} max={1} step={0.05} value={decontaminateStrength} onChange={(event) => setDecontaminateStrength(Number(event.target.value))} />
            </div>
            <button type="button" disabled={!processor?.capabilities.has('decontaminate-color') || processing} onClick={() => { void runProcessorAction(applyDecontaminate) }}>
              {processing ? t('panel.canvasforge.builtin.masks.action.processing') : t('panel.canvasforge.builtin.masks.action.applyDecontaminate')}
            </button>
            <button type="button" disabled={!processor?.capabilities.has('guided-matting') || processing} onClick={() => { void runProcessorAction(applyGuidedMatte) }}>
              {processing ? t('panel.canvasforge.builtin.masks.action.processing') : t('panel.canvasforge.builtin.masks.action.applyGuidedMatte')}
            </button>
          </>
        )}
        {activeTab === 'attributes' && layer.mask && (
          <>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.enabled')}</label>
              <Switch
                checked={layer.mask.enabled !== false}
                label={t('panel.canvasforge.builtin.masks.field.enabled')}
                onChange={(next) => updateMask('enabled', next)}
              />
            </div>
            <div className="canvasforge-property-row">
              <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.invert')}</label>
              <Switch
                checked={layer.mask.inverted}
                label={t('panel.canvasforge.builtin.masks.field.invert')}
                onChange={(next) => updateMask('inverted', next)}
              />
            </div>
          </>
        )}
        {activeTab === 'refine' && layer.mask && (
          <>
            <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.refinement')}</h3>
            {!refinementScope
              ? <button type="button" data-testid="mask-refinement-start" onClick={startRefinementSession}>{t('panel.canvasforge.builtin.masks.action.startRefinement')}</button>
              : <div className="canvasforge-property-actions" data-testid="mask-refinement-session" data-scope-id={refinementScope.scopeId} data-session-revision={refinementScope.sessionRevision}>
                  <span role="status">{t('panel.canvasforge.builtin.masks.status.refinementSession', { revision: refinementScope.sessionRevision })}</span>
                  <button type="button" data-testid="mask-refinement-undo" disabled={!refinementHistoryRef.current?.canUndo || processing} onClick={undoRefinement}>{t('editor.action.undo')}</button>
                  <button type="button" data-testid="mask-refinement-redo" disabled={!refinementHistoryRef.current?.canRedo || processing} onClick={redoRefinement}>{t('editor.action.redo')}</button>
                  <button type="button" data-testid="mask-refinement-cancel" onClick={cancelRefinementSession}>{t('panel.canvasforge.builtin.masks.action.cancelSession')}</button>
                </div>}
            {REFINEMENT_FIELDS.map((field) => {
              const value = refinementDraft[field]
              const min = field === 'contrast' || field === 'shiftEdge' ? -100 : 0
              return (
                <div className="canvasforge-property-row" key={field}>
                  <label className="canvasforge-property-label">{t(REFINEMENT_FIELD_KEYS[field])}</label>
                  <div className="canvasforge-mask-refinement-control">
                    <input
                    type="range"
                    min={min}
                    max={100}
                    step={1}
                    value={value}
                    disabled={!refinementScope || processing}
                    aria-label={t(REFINEMENT_SLIDER_KEYS[field])}
                    onChange={(event) => updateRefinement(field, Number(event.target.value))}
                  />
                  <output>{value}</output>
                  </div>
                </div>
              )
            })}
            <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.masks.hint.rustProcessor')}</p>
            <p className="canvasforge-placeholder-text" data-canvasforge-mask-eraser-hint>{t('panel.canvasforge.builtin.masks.hint.eraser')}</p>
            <div className="canvasforge-property-actions">
              <button type="button" data-testid="mask-refinement-preview" disabled={!refinementScope || !processor?.capabilities.has('mask-refine') || processing} onClick={() => { void runProcessorAction(previewRefinement) }}>
                {processing ? t('panel.canvasforge.builtin.masks.action.processing') : t('panel.canvasforge.builtin.masks.action.previewRefinement')}
              </button>
              <button type="button" disabled={!previewActive} onClick={clearRefinementPreview}>{t('panel.canvasforge.builtin.masks.action.clearPreview')}</button>
              <button type="button" data-testid="mask-refinement-confirm" disabled={!refinementScope || !processor?.capabilities.has('mask-refine') || processing} onClick={() => { void runProcessorAction(applyRefinement) }}>
                {processing ? t('panel.canvasforge.builtin.masks.action.processing') : t('panel.canvasforge.builtin.masks.action.confirmRefinement')}
              </button>
            </div>
          </>
        )}
      </section>
      {activeTab === 'attributes' && (
      <section className="canvasforge-properties-section" data-canvasforge-region="mask-source">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.source')}</h3>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.source.kindLabel')}</label>
          <select className="canvasforge-property-input" data-canvasforge-mask-source-kind value={maskSourceKind} disabled={maskSourceBusy} onChange={(event) => setMaskSourceKind(event.target.value as MaskSourceKind)}>
            {MASK_SOURCE_KINDS.map((source) => <option key={source} value={source}>{t(maskSourceLabelKey(source))}</option>)}
          </select>
        </div>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.source.modeLabel')}</label>
          <select className="canvasforge-property-input" data-canvasforge-mask-source-mode value={selectionToMaskMode} disabled={maskSourceBusy}
            onChange={(event) => setSelectionToMaskMode(event.target.value as SelectionToMaskMode)}>
            {SELECTION_TO_MASK_MODES.map((mode) => <option key={mode} value={mode}>{t(`panel.canvasforge.builtin.masks.selectionMode.${mode}`)}</option>)}
          </select>
        </div>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.source.feather')}</label>
          <div className="canvasforge-mask-refinement-control">
            <input type="range" min={0} max={50} step={1} value={maskFeather} disabled={maskSourceBusy} data-canvasforge-mask-source-feather
              aria-label={t('panel.canvasforge.builtin.masks.source.featherAria')}
              onChange={(event) => setMaskFeather(Number(event.target.value))} />
            <output>{maskFeather}px</output>
          </div>
        </div>
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.masks.source.hint')}</p>
        <div className="canvasforge-property-actions">
          <button type="button" data-canvasforge-mask-source-preview disabled={maskSourceBusy} onClick={() => { void previewMaskFromSource() }}>{t('panel.canvasforge.builtin.masks.source.preview')}</button>
          <button type="button" data-canvasforge-mask-source-apply disabled={maskSourceBusy || !maskSourcePreviewCoverage} onClick={() => { void applyMaskFromSource() }}>{t('panel.canvasforge.builtin.masks.source.apply')}</button>
          <button type="button" data-canvasforge-mask-source-cancel disabled={maskSourceBusy} onClick={() => { setMaskSourceError(null); setMaskSourceStatus(null); setMaskSourcePreviewCoverage(null); setMaskSourcePreviewUrl((current) => { if (current) URL.revokeObjectURL(current); return null }) }}>{t('panel.canvasforge.builtin.masks.source.cancel')}</button>
        </div>
        {maskSourcePreviewUrl && <img className="canvasforge-mask-source-preview" data-canvasforge-mask-source-preview-image src={maskSourcePreviewUrl} alt={t('panel.canvasforge.builtin.masks.source.previewAlt')} />}
        {maskSourceStatus && <p className="canvasforge-placeholder-text" data-canvasforge-mask-source-status>{maskSourceStatus}</p>}
        {maskSourceError && <p className="canvasforge-selection-options-notice" role="alert" data-canvasforge-mask-source-error={maskSourceError}>{t('panel.canvasforge.builtin.masks.source.failed')} — {maskSourceError}</p>}
        <div className="canvasforge-property-actions">
          <button type="button" data-canvasforge-mask-clear onClick={() => {
            if (!window.confirm(t('panel.canvasforge.builtin.masks.source.clearConfirm'))) return
            removeMask()
          }}>{t('panel.canvasforge.builtin.masks.source.clear')}</button>
        </div>
      </section>
      )}
      {activeTab === 'attributes' && (
      <section className="canvasforge-properties-section">
        <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.selection')}</h3>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.pixel')}</label>
          <span className="canvasforge-property-value" data-testid="pixel-selection-status">
            {pixelSelection ? pixelSelection.definition?.kind ?? t('panel.canvasforge.builtin.masks.field.active') : t('panel.canvasforge.builtin.masks.field.none')}
          </span>
        </div>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.selectionMode.label')}</label>
          <select
            className="canvasforge-property-input"
            data-canvasforge-selection-to-mask-mode={selectionToMaskMode}
            value={selectionToMaskMode}
            onChange={(event) => setSelectionToMaskMode(event.target.value as SelectionToMaskMode)}
          >
            {SELECTION_TO_MASK_MODES.map((mode) => (
              <option key={mode} value={mode}>{t(`panel.canvasforge.builtin.masks.selectionMode.${mode}`)}</option>
            ))}
          </select>
        </div>
        <div className="canvasforge-property-row">
          <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.output.label')}</label>
          <select
            className="canvasforge-property-input"
            data-canvasforge-selection-to-mask-output={selectionToMaskOutput}
            value={selectionToMaskOutput}
            onChange={(event) => setSelectionToMaskOutput(event.target.value as SelectionToMaskOutput)}
          >
            {SELECTION_TO_MASK_OUTPUTS.map((output) => (
              <option key={output} value={output}>{t(`panel.canvasforge.builtin.masks.output.${output}`)}</option>
            ))}
          </select>
        </div>
        <div className="canvasforge-property-actions">
          <label className="canvasforge-property-field">
            <Switch
              checked={selectionBakeMask}
              label={t('panel.canvasforge.builtin.masks.output.bakeMask')}
              dataAttribute="data-canvasforge-selection-bake-mask"
              onChange={setSelectionBakeMask}
            />
            <span>{t('panel.canvasforge.builtin.masks.output.bakeMask')}</span>
          </label>
          <label className="canvasforge-property-field">
            <Switch
              checked={selectionKeepOriginalMask}
              label={t('panel.canvasforge.builtin.masks.output.keepOriginalMask')}
              dataAttribute="data-canvasforge-selection-keep-original-mask"
              onChange={setSelectionKeepOriginalMask}
            />
            <span>{t('panel.canvasforge.builtin.masks.output.keepOriginalMask')}</span>
          </label>
        </div>
        {/*
          按语义分三组，而不是八个按钮平铺。
          「转换」改变选区的存在形式，「选区」是选择操作，「填充」写遮罩像素——
          混在一起时用户得逐个读完才知道从哪下手。
        */}
        <div className="canvasforge-property-actions" role="group" aria-label={t('panel.canvasforge.builtin.masks.group.convert')}>
          <button
            type="button"
            data-canvasforge-mask-action="selection-to-mask"
            disabled={!layer || (
              selectionToMaskOutput === 'selection'
                ? !layer.mask
                : !pixelSelection || (
                  selectionToMaskOutput === 'current-layer'
                    ? (selectionToMaskMode === 'new' ? Boolean(layer.mask) : !layer.mask)
                    : false
                )
            )}
            onClick={selectionToMask}
          >{t('panel.canvasforge.builtin.masks.action.selectionToMask')}</button>
          <button type="button" data-canvasforge-mask-action="mask-to-selection" disabled={!layer.mask} onClick={maskToSelection}>{t('panel.canvasforge.builtin.masks.action.maskToSelection')}</button>
        </div>
        <div className="canvasforge-property-actions" role="group" aria-label={t('panel.canvasforge.builtin.masks.group.selection')}>
          <button type="button" data-canvasforge-selection-command="invert" onClick={() => { void selectionCommands.invertSelection() }}>{t('panel.canvasforge.builtin.masks.selectionCommand.invert')}</button>
          <button type="button" data-canvasforge-selection-command="all" onClick={() => { void selectionCommands.selectAll() }}>{t('panel.canvasforge.builtin.masks.selectionCommand.all')}</button>
          <button type="button" data-canvasforge-selection-command="none" onClick={() => selectionCommands.deselect()}>{t('panel.canvasforge.builtin.masks.selectionCommand.none')}</button>
        </div>
        <div className="canvasforge-property-actions" role="group" aria-label={t('panel.canvasforge.builtin.masks.group.fill')}>
          <button type="button" data-canvasforge-mask-action="fill-black" disabled={!pixelSelection && !selectionDraft.coverage} onClick={() => { void selectionCommands.fillSelection('black') }}>{t('panel.canvasforge.builtin.masks.fill.black')}</button>
          <button type="button" data-canvasforge-mask-action="fill-white" disabled={!pixelSelection && !selectionDraft.coverage} onClick={() => { void selectionCommands.fillSelection('white') }}>{t('panel.canvasforge.builtin.masks.fill.white')}</button>
          <button type="button" data-canvasforge-mask-action="clear-selection" disabled={!pixelSelection} onClick={() => setPixelSelection(undefined)}>{t('panel.canvasforge.builtin.masks.action.clearSelection')}</button>
        </div>
      </section>
      )}
    </div>
  )
}

export const masksPanelDefinition: PanelDefinition = {
  id: PANEL_ID,
  title: 'Masks',
  titleKey: 'panel.canvasforge.builtin.masks.title',
  component: MasksPanel as ComponentType<PanelProps>,
  defaultDock: 'right-bottom',
  order: 2,
}

export const MASKS_PANEL_PLUGIN_ID = 'canvasforge.builtin.masks-panel'

export function createMasksPanelPlugin(): ReactEditorPlugin {
  return {
    id: MASKS_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerPanel(masksPanelDefinition)
    },
  }
}

function assertFreshImageTarget(
  getCurrentDocument: () => EditorDocument,
  expectedDocumentId: string,
  layerId: string,
  sourceAsset: DocumentAsset,
  expectedMask?: { id: string; asset: DocumentAsset; state?: LayerMask },
  expectNoMask = false,
): void {
  const document = getCurrentDocument()
  const layer = document.id === expectedDocumentId ? document.layers[layerId] : undefined
  if (
    layer?.type !== 'image'
    || layer.locked
    || document.assets[sourceAsset.id] !== sourceAsset
    || layer.assetId !== sourceAsset.id
    || (expectedMask && (layer.mask?.assetId !== expectedMask.id || document.assets[expectedMask.id] !== expectedMask.asset || (expectedMask.state && layer.mask !== expectedMask.state)))
    || (expectNoMask && Boolean(layer.mask))
  ) {
    throw new ProcessorBoundaryError('target-changed', 'Image or Mask target changed while processing; result was discarded')
  }
}

function refinementParametersEqual(left: RefinementParameters, right: RefinementParameters): boolean {
  return left.smooth === right.smooth
    && left.feather === right.feather
    && left.contrast === right.contrast
    && left.shiftEdge === right.shiftEdge
}

function abortError(message: string): Error {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}
