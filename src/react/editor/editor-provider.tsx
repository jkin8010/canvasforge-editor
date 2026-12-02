import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'
import { getLocalAssetStore } from '../assets/local-asset-store.js'
import { ensureBuiltinTextureAsset } from '../texture/builtin-texture.js'
import { mimeTypeFromDataUrl, readImageFileSizeFromDataUrl } from '../texture/texture-asset-picker.js'

import {
  EditorSessionScope,
  createDeleteLayerPatches,
  InteractionSessionStore,
  type EditorDocument,
  type InteractionMode,
  type SelectionState,
} from '../../core/index.js'
import { createProcessorResultPatches, type AssetResult, type ImageChannel, type ImageProcessor, type ProcessorResultPatchOptions } from '../../processor/index.js'
import type { EditorEngine } from '../../engine/index.js'
import type { EngineFactory } from '../../engine/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import { applyDocumentPatches } from '../../core/document/apply-document-patches.js'
import { CommandManager } from '../../core/commands/command-manager.js'
import type { HistoryState } from '../../core/commands/types.js'
import { EditorContext, type DrawingStyleSettings, type EditorContextValue, type MaskBrushSettings, type ProcessorResultTarget, type SelectionDraftActions } from './editor-context.js'
import { useEditorSession } from '../session/editor-session-context.js'
import { isActiveEditorKeyboardScope, registerEditorKeyboardScope } from './editor-keyboard-scope.js'
import { isEditableTarget, isTextEntryTarget } from './text-entry.js'
import {
  detectShortcutPlatform,
  findShortcutAction,
  getDefaultActionRegistry,
  isActionEnabled,
  runAction,
  type ActionRegistry,
  type ShortcutEvent,
  type ShortcutPlatform,
} from '../actions/index.js'

/** 入口提示自动消失的时长：用户已经看到过，不该永久占住参数栏。 */
const ENTRY_NOTICE_DISMISS_MS = 8000
import { isResizeModeShortcut, nextResizeMode } from './resize-mode-shortcut.js'
import { ResizeModeToast, type ResizeModeNotice } from '../workspace/resize-mode-toast.js'
import { DEFAULT_RESIZE_MODE, type ResizeMode } from '../../engine/types.js'
import { useI18nOptional } from '../../i18n/index.js'
import { getFillColors, subscribeFillColors } from '../fill/fill-colors.js'
import { INITIAL_SELECTION_DRAFT, selectionDraftReducer } from '../selection/selection-draft-reducer.js'
import type { SelectionRaster } from '../../core/selection/index.js'
import type { MarqueeShape } from '../selection/selection-marquee.js'
import type { SelectionMode } from '../selection/selection-lasso.js'
import type { WandOptions } from '../selection/selection-wand.js'
import {
  classifyObjectSelectionConfidence,
  OBJECT_SELECTION_CONFIDENCE_THRESHOLD,
  createObjectSelectionDraftPreview,
  objectSelectionDiscardReason,
  objectSelectionRevision,
  type ObjectSelectionActions,
  type ObjectSelectionPrompt,
  type ObjectSelectionProvider,
  type ObjectSelectionState,
} from '../selection/object-selection.js'
import { composeDocumentImage, prepareWandCompositionAssets } from '../selection/selection-wand.js'
import type { ReactPluginHost } from '../plugins/react-plugin-host.js'
import { DEFAULT_BACKGROUND_PREVIEW, type BackgroundPreviewMode } from '../../engine/types.js'
import { createCropPatches, type CropRect } from '../crop/crop-document.js'
import {
  createClearTrimPatches,
  createConvertTrimPatches,
  createTrimPatches,
  readTrim,
} from '../crop/trim-document.js'
import { coverageToPngDataUrl } from '../selection/selection-overlay-geometry.js'
import { createDocumentSelectionConfirmPayload, documentSelectionAssetId } from '../selection/selection-document-space.js'
import { createMaskSelectionConfirmPayload } from '../selection/selection-mask-confirm.js'
import { resolveEditTarget, type SelectionEditTarget } from '../selection/selection-edit-target.js'
import { resolveSelectionScope, type ResolvedSelectionScope } from './selection-scope.js'
import { isLassoDraftKeyboardActive } from '../selection/selection-lasso-keyboard.js'
import {
  createSelectionToMaskOutputPayloadAsync,
  type SelectionToMaskOutput,
  type SelectionToMaskOutputOptions,
} from '../selection/selection-mask-output.js'
import { createCoverageFromPixels, decodeSelectionPixels } from '../selection/selection-coverage-source.js'
import { resampleLayerCoverageToDocumentSpace } from '../selection/selection-document-space.js'
import type { SelectionRefineSession } from '../selection/selection-refine-session.js'
import {
  combineMaskWithSelection,
  createSelectionToMaskPayload,
  emptyCoverage,
  fillMaskCoverage,
  fillSelectionAssetCoverage,
  invertCoverage,
  resolveMaskSpaceCoverage,
  selectAllCoverage,
  type SelectionFill,
  type SelectionToMaskMode,
} from '../selection/selection-mask-operations.js'
import { createSelectionRaster, type SelectionRaster as SelectionRasterType } from '../../core/selection/index.js'
import { DOCUMENT_SCOPE_LAYER_ID } from '../selection/selection-marquee.js'
import type { I18n } from '../../i18n/index.js'
import { applyWarpDraft, hasWarpGeometryChange } from '../warp/warp-apply.js'
import { createMockWarpCandidateProvider, createWarpCandidateRequest, type WarpCandidateProvider } from '../warp/warp-candidate-provider.js'
import { validateWarpCandidate } from '../warp/warp-candidate.js'
import { createWarpEntry, isWarpTargetAlive } from '../warp/warp-integration.js'
import { applyTextureDraft, createTextureEntry } from '../texture/texture-apply.js'
import {
  hasTextureChange,
  initialTextureSessionState,
  textureSessionReducer,
  type TextureSessionAction,
  type TextureSessionState,
} from '../texture/texture-session.js'
import {
  canApplyWarp as canApplyWarpSession,
  initialWarpSessionState,
  warpSessionReducer,
  type WarpSessionAction,
  type WarpSessionState,
} from '../warp/warp-session.js'

interface InteractionPatchQueue {
  pending: readonly DocumentPatch[] | null
  frame: number | null
  processing: Promise<void>
}

interface EditorProviderProps {
  engineFactory: EngineFactory
  document: EditorDocument
  processor?: ImageProcessor
  initialSelection?: readonly string[]
  keyboardScopeId: string
  /**
   * 本 provider 实例的作业作用域 id。`EditorWorkspace` 用独立的 `useId()` 生成；
   * 嵌套工作区（Mask Editor）会复用传入 processor 已有的 scope，使拥有该子会话的
   * 调用方仍能用同一个 scope 取消它的作业。
   */
  jobScopeId?: string
  /** CUT-05：插件宿主（提供 Object Selection Provider 注册表；直接使用 Provider 时可省略）。 */
  pluginHost?: ReactPluginHost
  onDocumentChange?(document: EditorDocument): void
  onApplyPatchesReady?(applyPatches: EditorContextValue['applyPatches'] | null): void
  /**
   * 宿主注入的 Warp 候选 provider（E7.4）。
   *
   * 缺省用 Mock。真实感知实现见 `warp-perception-provider.ts`：
   * 编辑器只负责掩码→网格的几何推导，网络与存储由宿主完成。
   */
  warpCandidateProvider?: WarpCandidateProvider
  /** SELECT-MASK-OUTPUT-01：Selection→Mask「新文档」输出由宿主持久化/切换。 */
  onRequestNewDocument?(document: EditorDocument): void
  /**
   * 快捷键分发读的注册表；缺省是进程内共享的内置注册表（`getDefaultActionRegistry()`）。
   *
   * 宿主注入自己的注册表时**必须**同时交给本 provider 与菜单栏（`EditorWorkspace`
   * 的 `actionRegistry` 已经两处都传）：只注入一边，就会出现"菜单里没有、快捷键却能按"
   * 或者"菜单里有、快捷键按不动"——正是 0.3.x 消灭的那条分叉。
   */
  actionRegistry?: ActionRegistry
  /** 动作失败的出口；缺省写 console.error。菜单栏接受同一个钩子。 */
  onActionError?(error: unknown, actionId: string): void
  children: ReactNode
}

/** 1×1 全透明 PNG：网格变形会话期间用它顶替源图层，避免原图与变形预览重影。 */
const TRANSPARENT_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/**
 * ⌘/Ctrl+D（不带 Shift/Alt）：浏览器用它打开「添加收藏」对话框。
 *
 * 文本录入里必须拦掉：编辑器不接管这个组合键，但也不该让用户按出一个系统弹窗。
 * 判定只看按键与修饰键，不看注册表命中——动作被换掉时这条保护仍然在。
 */
function isBookmarkGesture(event: ShortcutEvent, platform: ShortcutPlatform): boolean {
  if (event.shiftKey || event.altKey) return false
  const modPressed = platform === 'mac' ? event.metaKey : event.ctrlKey
  return modPressed && event.key.toLowerCase() === 'd'
}

export function EditorProvider({
  engineFactory,
  document,
  processor,
  initialSelection = [],
  keyboardScopeId,
  jobScopeId,
  pluginHost,
  onDocumentChange,
  onApplyPatchesReady,
  warpCandidateProvider,
  onRequestNewDocument,
  actionRegistry,
  onActionError,
  children,
}: EditorProviderProps): ReactNode {
  const session = useEditorSession()
  const engine = session.status.state === 'ready' ? session.status.engine : null

  // 兜底 scope id：直接使用 EditorProvider（不经过 EditorWorkspace）时也必须有作用域，
  // 否则取消语义会退化为"无从取消"。
  const fallbackJobScopeId = useId()
  const effectiveJobScopeId = jobScopeId ?? processor?.jobScopeId ?? fallbackJobScopeId

  /**
   * 对外暴露的 processor 一律带本 provider 的 scope 标记：既让所有
   * `useEditor().processor` 调用方零改动获得作用域，也让取消只影响本会话。
   */
  const scopedProcessor = useMemo<ImageProcessor | undefined>(() => {
    if (!processor) return undefined
    return processor.jobScopeId === effectiveJobScopeId ? processor : processor.forScope(effectiveJobScopeId)
  }, [processor, effectiveJobScopeId])

  const sessionScope = useMemo(() => new EditorSessionScope(effectiveJobScopeId), [effectiveJobScopeId])

  const [selection, setSelectionState] = useState<readonly string[]>(initialSelection)
  // SEL-DOC-01 rev3：编辑目标（元素/蒙版缩略图）决定选区作用域；默认跟随"当前选中图层"的 content。
  const [explicitEditTarget, setExplicitEditTarget] = useState<SelectionEditTarget | null>(null)
  const editTarget = useMemo(
    () => resolveEditTarget({ selection, explicit: explicitEditTarget }),
    [selection, explicitEditTarget],
  )
  // 两种作用域的已确认选区**分别保存、互不覆盖**；content 是文档级（全文档一份），
  // mask 是每图层一份（同一图层切回时恢复各自最新一次）。
  const [contentSelection, setContentSelection] = useState<SelectionState | undefined>()
  const [maskSelections, setMaskSelections] = useState<Readonly<Record<string, SelectionState>>>({})
  const pixelSelection = useMemo<SelectionState | undefined>(() => {
    if (editTarget?.kind === 'mask') return maskSelections[editTarget.layerId]
    return contentSelection
  }, [contentSelection, editTarget, maskSelections])
  const setPixelSelection = useCallback((selection: SelectionState | undefined) => {
    const target = editTargetRef.current
    if (target?.kind === 'mask') {
      setMaskSelections((current) => {
        const next = { ...current }
        if (selection) next[target.layerId] = selection
        else delete next[target.layerId]
        return next
      })
      return
    }
    setContentSelection(selection)
  }, [])
  // Selection Draft（CUT-01C-2）：预览只改 draft，Confirm 才写一笔主 History。
  const [selectionDraft, dispatchSelectionDraft] = useReducer(selectionDraftReducer, INITIAL_SELECTION_DRAFT)
  // 动作对象要稳定（避免每次状态变化重建），因此 **ref 读最新状态**：
  // 直接用闭包里的 `selectionDraft` 会读到 memo 创建时那一份，preview→confirm 之间永远看不到新状态。
  // Marquee 形状（CUT-02）：工具选项与画布交互共享同一份状态。
  const [marqueeShape, setMarqueeShape] = useState<MarqueeShape>('rectangle')
  // CUT-03：选区交互模式（默认 marquee；矩形/椭圆是 marquee 的子选项）。
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('marquee')

  // CUT-05 Object Selection：Provider 注册表（插件注册，工作区经 pluginHost 传入）与 UI 状态机。
  const OBJECT_PROVIDERS_EMPTY: readonly ObjectSelectionProvider[] = useMemo(() => [], [])
  const objectSelectionProviders = useSyncExternalStore(
    useCallback((listener: () => void) => pluginHost?.objectSelection.subscribe(listener) ?? (() => undefined), [pluginHost]),
    useCallback(() => pluginHost?.objectSelection.getSnapshot() ?? OBJECT_PROVIDERS_EMPTY, [pluginHost, OBJECT_PROVIDERS_EMPTY]),
  )
  const [objectSelection, setObjectSelection] = useState<ObjectSelectionState>({
    providerId: null,
    prompt: 'point',
    confidenceThreshold: OBJECT_SELECTION_CONFIDENCE_THRESHOLD,
    status: 'idle',
  })
  const objectSelectionRef = useRef(objectSelection)
  objectSelectionRef.current = objectSelection
  const objectProvidersRef = useRef(objectSelectionProviders)
  objectProvidersRef.current = objectSelectionProviders
  const objectAbortRef = useRef<AbortController | null>(null)
  const objectRequestSeqRef = useRef(0)

  // 默认选中第一个 Provider；Provider 列表变化（插件热替换）时回退/补齐。
  useEffect(() => {
    // FIX-OBJECT-RACE：当前 Provider 被注销时必须**使在途请求失效**（abort + 递增序号），
    // 否则迟到结果仍可能写入候选预览；同时清空"正在运行"的状态。
    const selectedProviderId = objectSelectionRef.current.providerId
    const selectedProviderExists = selectedProviderId !== null
      && objectSelectionProviders.some((provider) => provider.id === selectedProviderId)
    if (selectedProviderId !== null && !selectedProviderExists) {
      objectAbortRef.current?.abort()
      objectAbortRef.current = null
      objectRequestSeqRef.current += 1
    }
    setObjectSelection((current) => {
      const exists = current.providerId !== null && objectSelectionProviders.some((provider) => provider.id === current.providerId)
      if (exists) return current
      const nextId = objectSelectionProviders[0]?.id ?? null
      if (nextId === null) {
        return current.status === 'unavailable' ? current : { ...current, providerId: null, status: 'unavailable' }
      }
      return { ...current, providerId: nextId, status: current.status === 'unavailable' ? 'idle' : current.status }
    })
  }, [objectSelectionProviders])
  // CUT-04：Magic Wand 参数（默认值：tolerance 32 / Point 采样 / All Layers / 连续 / 抗锯齿）。
  const [wandOptions, setWandOptions] = useState<WandOptions>({
    tolerance: 32,
    sample: 'point',
    source: 'all-layers',
    contiguous: true,
    antiAlias: true,
  })
  // CUT-07-BACKDROP-01：背景检查只是视图状态（不进文档/History）。
  const [backgroundPreview, setBackgroundPreviewState] = useState<BackgroundPreviewMode>(DEFAULT_BACKGROUND_PREVIEW)
  const [backgroundPreviewOptions, setBackgroundPreviewOptions] = useState<import('../../engine/types.js').BackgroundPreviewOptions | undefined>()
  const setBackgroundPreview = useCallback((mode: BackgroundPreviewMode, options?: import('../../engine/types.js').BackgroundPreviewOptions): void => {
    setBackgroundPreviewState(mode)
    if (options !== undefined) setBackgroundPreviewOptions(options)
  }, [])
  // CUT-07：破坏式裁切工具的草稿框与比例锁定（应用前不写文档/History）。
  const [cropFrame, setCropFrame] = useState<CropRect | null>(null)
  const [cropAspectRatio, setCropAspectRatio] = useState<number | null>(null)
  const [cropNoticeKey, setCropNoticeKey] = useState<string | null>(null)
  const [trimEditing, setTrimEditing] = useState(false)
  const [trimNoticeKey, setTrimNoticeKey] = useState<string | null>(null)
  const [selectionNoticeKey, setSelectionNoticeKey] = useState<string | null>(null)
  const [confirmedSelection, setConfirmedSelection] = useState<{ layerId: string; scope: 'document' | 'mask'; assetId: string; coverage: SelectionRaster } | null>(null)
  /** 文档级选区资产：不进 History，但需要随文档存在以便填充/蒙版解析。 */
  const selectionAssetRef = useRef<{ documentId: string; assetId: string; asset: EditorDocument['assets'][string] } | null>(null)
  const [selectionRefineSession, setSelectionRefineSession] = useState<SelectionRefineSession | null>(null)
  const selectionRefineTokenRef = useRef(0)
  // WARP-02：局部网格变形的独立草稿会话。只改草稿，确认时写**一笔**主 History。
  const [warpState, setWarpState] = useState<WarpSessionState>(initialWarpSessionState)
  const [warpControlId, setWarpControlId] = useState<string | null>(null)
  /**
   * WARP-04：AI 候选 provider。
   *
   * 当前固定用确定性 Mock：它验证的是"请求→候选→对比→采纳/丢弃"这条链路，
   * **不是**图像质量。真实 provider 接入时替换这一个变量即可。
   */
  const [warpCandidateBusy, setWarpCandidateBusy] = useState(false)
  /** 宿主注入的候选 provider；缺省用 Mock。 */
  const warpCandidateProviderRef = useRef<WarpCandidateProvider | null>(warpCandidateProvider ?? null)
  useEffect(() => {
    // 宿主传入的 provider 优先；`null` 时回退 Mock。
    warpCandidateProviderRef.current = warpCandidateProvider ?? null
  }, [warpCandidateProvider])
  const setWarpCandidateProvider = useCallback((provider: WarpCandidateProvider | null): void => {
    warpCandidateProviderRef.current = provider
  }, [])
  const proposeWarpCandidate = useCallback(async (): Promise<void> => {
    const state = warpState
    if (!state.draft || !state.identity || state.status !== 'editing') return
    setWarpCandidateBusy(true)
    try {
      // provider 可注入：默认 Mock（离线可用）；宿主可用 `warpCandidateProvider`
      // 传入基于感知的真实实现（见 `warp-perception-provider.ts`）。
      const provider = warpCandidateProviderRef.current ?? createMockWarpCandidateProvider()
      const candidate = await provider.propose(createWarpCandidateRequest({
        definition: state.draft,
        documentId: state.identity.documentId,
        baseRevision: state.identity.baseRevision,
        capabilityVersion: state.draft.algorithmVersion,
      }))
      // 接受前必须校验：期间用户可能又拖了控制点或切了文档。
      const validation = validateWarpCandidate({
        candidate,
        currentDocumentId: state.identity.documentId,
        currentRevision: state.identity.baseRevision,
        currentLayerId: state.identity.layerId,
        currentSourceAssetId: state.identity.sourceAssetId,
        currentSourceRevision: state.identity.sourceRevision,
        currentWarpRevision: state.draft.warpRevision,
      })
      if (!validation.ok) {
        // 必须可见：静默 return 会让用户看到"点了没反应"，而这恰恰是最难自查的失败。
        console.warn('[warp] candidate rejected', validation.code, validation.message)
        setWarpState((current) => warpSessionReducer(current, {
          type: 'notice',
          noticeKey: 'editor.warp.candidate.stale',
        }))
        return
      }
      setWarpState((current) => warpSessionReducer(current, { type: 'setCandidate', candidate }))
    } catch (error) {
      // 真实 provider 无法给出候选时必须明确告知，而不是静默无反应。
      // 例如分割没有识别到主体、或宿主传输层不可用。
      const message = error instanceof Error ? error.message : String(error)
      setWarpState((current) => warpSessionReducer(current, {
        type: 'notice',
        noticeKey: 'editor.warp.candidate.unavailable',
      }))
      console.warn('[warp] candidate unavailable', message)
    } finally {
      setWarpCandidateBusy(false)
    }
  }, [warpState])

  const dispatchWarp = useCallback((action: WarpSessionAction): void => {
    setWarpState((current) => warpSessionReducer(current, action))
  }, [])
  // TEX-01：对象贴图草稿会话。与 Warp 同一纪律：只改草稿，确认写一笔主 History。
  const [textureState, setTextureState] = useState<TextureSessionState>(initialTextureSessionState)
  const dispatchTexture = useCallback((action: TextureSessionAction): void => {
    setTextureState((current) => textureSessionReducer(current, action))
  }, [])
  /**
   * TEX-01：可选遮挡 Mask —— 取自**目标图层**已有的蒙版。
   *
   * 只暴露目标图层自己的 mask：贴图的遮挡语义是"限制在该图层的可见范围内"，
   * 拿别的图层的蒙版来遮贴图没有明确语义，还会让用户困惑。
   */
  /**
   * TEX-01：纹理选择器的开关状态放在 provider 层。
   *
   * 原因：图层右键菜单与**画布右键菜单**是两处渲染入口，但只有图层面板那处
   * 传了 `onRequestTexture`；画布右键点「纹理贴图」时回调缺失，菜单关掉却没反应。
   * 状态提升到 provider 后两处共用同一入口，不会再出现"只有某个入口能用"。
   */
  const [texturePickerOpen, setTexturePickerOpen] = useState(false)
  const openTexturePicker = useCallback((): void => { setTexturePickerOpen(true) }, [])
  const textureMaskOptions = useMemo(() => {
    const layerId = textureState.draft?.layerId
    if (!layerId) return []
    const current = document
    const layer = current.layers[layerId]
    const maskAssetId = layer?.mask?.assetId
    if (!maskAssetId) return []
    const asset = current.assets[maskAssetId]
    if (!asset) return []
    return [{ assetId: maskAssetId, label: `${layer?.name ?? layerId} · mask` }]
  }, [document, textureState.draft?.layerId])
  // TEX-01：贴图预览需要已解码的纹理图片；按当前草稿的纹理资产加载一次。
  /*
   * 入口提示是瞬时反馈：reducer 不会自己清 noticeKey，一条旧失败会一直挂在参数栏上。
   * 8 秒后自动清掉——它只在用户刚点完菜单的那几秒有意义，之后留着只会压住别的信息。
   * 用 status 无关的清理：applyFailed 也写 noticeKey，同样属于"看过就该散"的提示。
   */
  const warpNoticeKey = warpState.noticeKey
  useEffect(() => {
    if (warpNoticeKey === null || warpNoticeKey === undefined) return
    const timer = setTimeout(() => {
      setWarpState((state) => warpSessionReducer(state, { type: 'notice', noticeKey: null }))
    }, ENTRY_NOTICE_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [warpNoticeKey])

  const textureNoticeKey = textureState.noticeKey
  useEffect(() => {
    if (textureNoticeKey === null || textureNoticeKey === undefined) return
    const timer = setTimeout(() => {
      setTextureState((state) => textureSessionReducer(state, { type: 'notice', noticeKey: null }))
    }, ENTRY_NOTICE_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [textureNoticeKey])

  const [texturePreviewImage, setTexturePreviewImage] = useState<HTMLImageElement | null>(null)
  /**
   * WARP-02：变形预览用的**源图层图片**。
   *
   * 没有它，拖控制点只能看到网格线在动，容易被误认为"只是元素变换"。
   * 按草稿的源资产加载一次；草稿消失或换图层时释放。
   */
  const [warpSourceImage, setWarpSourceImage] = useState<HTMLImageElement | null>(null)
  const warpSourceAssetId = warpState.draft?.sourceAssetId
  useEffect(() => {
    if (!warpSourceAssetId) {
      setWarpSourceImage(null)
      return
    }
    // 资产来源可能是 `data`、`local`(IndexedDB) 或 `external`。
    //
    // `local` 需要特别处理：`resolveDocumentAssetUrl` 同步查一个内存注册表，
    // 而大图导入的字节在 IndexedDB 里，注册表未必有条目。此时同步解析得到
    // `undefined`，预览退化成"只画网格"——用户采纳候选后看不到任何像素变化。
    const asset = runtimeDocumentRef.current.assets[warpSourceAssetId]
    const resolveSource = async (): Promise<string | undefined> => {
      const direct = resolveDocumentAssetUrl(asset)
      if (direct) return direct
      if (asset?.source?.kind !== 'local') return undefined
      // 异步兜底：直接从 IndexedDB 取字节并转成 object URL。
      const blob = await getLocalAssetStore().getBlob(asset.source.key)
      return blob ? URL.createObjectURL(blob) : undefined
    }
    let cancelled = false
    let objectUrl: string | undefined
    void (async () => {
      try {
        const url = await resolveSource()
        if (cancelled) return
        if (!url) { setWarpSourceImage(null); return }
        // 只有自己创建的 object URL 才需要 revoke。
        if (!resolveDocumentAssetUrl(asset)) objectUrl = url
        const image = new Image()
        image.onload = () => { if (!cancelled) setWarpSourceImage(image) }
        image.onerror = () => { if (!cancelled) setWarpSourceImage(null) }
        image.src = url
      } catch {
        if (!cancelled) setWarpSourceImage(null)
      }
    })()
    return () => {
      cancelled = true
      setWarpSourceImage(null)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [warpSourceAssetId])

  /**
   * 进入网格变形时**隐藏源图层**，由叠层绘制变形后的像素。
   *
   * 否则原图层与变形预览同时可见，会显示成重影——看起来像"图片没变形，只是多了个影子"。
   * 用 1×1 透明 PNG 顶替（引擎已有 `setLayerPreviewSource`，无需新增能力）。
   * 退出/取消时清除，让原图恢复。
   */
  const warpPreviewLayerId = warpState.status === 'editing' ? warpState.draft?.layerId : undefined
  useEffect(() => {
    const engineInstance = engine
    if (!engineInstance?.setLayerPreviewSource || !warpPreviewLayerId) return
    try {
      engineInstance.setLayerPreviewSource(warpPreviewLayerId, TRANSPARENT_PIXEL)
    } catch {
      // 隐藏失败不影响编辑：最差只是有重影。
    }
    return () => {
      try {
        engineInstance.setLayerPreviewSource?.(warpPreviewLayerId, null)
      } catch {
        // 恢复失败不阻塞会话结束。
      }
    }
  }, [engine, warpPreviewLayerId])
  const textureAssetId = textureState.draft?.textureAssetId
  useEffect(() => {
    if (!textureAssetId) {
      setTexturePreviewImage(null)
      return
    }
    const current = runtimeDocumentRef.current
    const asset = current.assets[textureAssetId]
    if (!asset || asset.source.kind !== 'data') {
      setTexturePreviewImage(null)
      return
    }
    let cancelled = false
    const image = new Image()
    image.onload = () => { if (!cancelled) setTexturePreviewImage(image) }
    image.src = asset.source.data
    return () => {
      cancelled = true
      setTexturePreviewImage(null)
    }
  }, [textureAssetId])

  // CUT-02-FIX4：已确认选区被清除或替换后，确认缓存必须失效。
  // 否则后续 Add/Subtract 会把**已清除的旧选区**当作 base 合并回来（缓存与选区资产可能仍在文档中）。
  useEffect(() => {
    setConfirmedSelection((cache) => {
      if (!cache) return cache
      const liveAssetId = pixelSelection?.definition?.kind === 'raster' ? pixelSelection.definition.assetId : undefined
      return liveAssetId === cache.assetId ? cache : null
    })
  }, [pixelSelection])

  const editTargetRef = useRef(editTarget)
  editTargetRef.current = editTarget
  const onRequestNewDocumentRef = useRef(onRequestNewDocument)
  onRequestNewDocumentRef.current = onRequestNewDocument
  // 切换编辑目标 ⇒ 丢弃**未确认** draft（已确认选区按作用域保留在各自槽位里）。
  // 注意：仅当**作用域真的改变**时丢弃 —— content→content（换选中图层）仍是文档级目标，
  // draft 保持有效；content↔mask、mask→另一个图层的 mask、以及目标消失时才丢弃。
  const previousEditTargetRef = useRef<SelectionEditTarget | null>(null)
  useEffect(() => {
    const previous = previousEditTargetRef.current
    previousEditTargetRef.current = editTarget
    const scopeChanged = (previous?.kind ?? null) !== (editTarget?.kind ?? null)
      || (editTarget?.kind === 'mask' && previous?.layerId !== editTarget.layerId)
    if (scopeChanged) dispatchSelectionDraft({ type: 'invalidate' })
  }, [editTarget])
  const selectionDraftRef = useRef(selectionDraft)
  selectionDraftRef.current = selectionDraft
  const selectionRequestRef = useRef(0)
  /**
   * 默认选中「移动」工具。
   *
   * 初始为 `null` 时参数栏显示「没有可用的工具」，编辑器一打开就像坏了；
   * 而移动是唯一不会误改内容的工具，用它做默认最安全。
   * 若宿主没有注册该工具，`activeTool` 会退回 `null`，行为与之前一致。
   */
  const [activeToolId, setActiveToolId] = useState<string | null>('canvasforge.placeholder.pointer')
  /*
   * 形状/文字的默认填充 = 当前**前景色**。
   *
   * 之前写死一个珊瑚色，和取色器/色块显示的"当前颜色"是两回事：
   * 用户换了前景色，新建的形状还是旧颜色。现在跟随前景色，
   * 与"前景色就是要画上去的颜色"这一惯例一致。
   */
  const [drawingStyle, setDrawingStyleState] = useState<DrawingStyleSettings>({
    fill: getFillColors().foreground, stroke: '#333333', strokeWidth: 0, fontSize: 24,
  })
  // 前景色变化时，新建形状/文字跟随更新（用户手动改过 drawingStyle.fill 也以最新前景色为准）。
  useEffect(() => subscribeFillColors(() => {
    setDrawingStyleState((current) => ({ ...current, fill: getFillColors().foreground }))
  }), [])

  const [maskBrushSettings, setMaskBrushSettingsState] = useState<MaskBrushSettings>({
    radius: 32,
    hardness: 0.15,
    opacity: 0.85,
    target: 'normal',
    mode: 'erase',
  })
  const [history, setHistory] = useState<HistoryState>({
    canUndo: false,
    canRedo: false,
    entries: [],
    currentIndex: -1,
  })
  const [interactionSession, setInteractionSession] = useState<ReturnType<InteractionSessionStore['begin']> | null>(null)
  const [channelPreview, setChannelPreviewState] = useState<{ layerId: string; channels: readonly ImageChannel[]; source: string; result: AssetResult; target: ProcessorResultTarget } | null>(null)
  const [resizeMode, setResizeMode] = useState<ResizeMode>(DEFAULT_RESIZE_MODE)
  const [resizeModeNotice, setResizeModeNotice] = useState<ResizeModeNotice | null>(null)
  const resizeModeRef = useRef<ResizeMode>(resizeMode)
  const dismissResizeModeNotice = useCallback(() => setResizeModeNotice(null), [])
  const channelPreviewUrlRef = useRef<string | null>(null)

  const [runtimeDocument, setRuntimeDocument] = useState(document)
  const runtimeDocumentRef = useRef(runtimeDocument)
  runtimeDocumentRef.current = runtimeDocument
  const initialSelectionRef = useRef(initialSelection)
  const getCurrentDocument = useCallback(() => runtimeDocumentRef.current, [])

  /**
   * 只在**文档实例被替换**时取消本会话的在途作业。
   *
   * 不能按 `document` 对象身份判断：`EditorWorkspace` 每次补丁落地都会把新的
   * `EditorDocument` 作为 prop 传下来，按对象身份会在**每次编辑**时都取消一次
   * （这正是旧实现里"一次编辑全局取消在途工作"的来源）。这里按 `document.id` 判断，
   * 只有文档真的被换掉才失效。在 `EditorWorkspace` 中以 `activeDocument.id` 作 key 的
   * 情况下，真正的文档替换通常表现为卸载/重挂载（见下面的卸载清理）。
   */
  const documentIdRef = useRef(document.id)
  useLayoutEffect(() => {
    if (documentIdRef.current !== document.id) {
      documentIdRef.current = document.id
      sessionScope.end()
      sessionScope.cancelInFlight(scopedProcessor, 'Document changed')
      sessionScope.start()
    }
    runtimeDocumentRef.current = document
    setRuntimeDocument(document)
  }, [document, scopedProcessor, sessionScope])

  /**
   * 会话存活标记 + 卸载时取消本作用域在途作业。
   * 卸载后旧闭包里的异步回调会拿着过期的 `getCurrentDocument()` 通过目标校验，
   * 因此必须让 sessionScope 失效，由其在下层写入点拦下迟到结果（见下面的 applyPatches 守卫）。
   */
  useEffect(() => {
    sessionScope.start()
    return () => {
      sessionScope.end()
      sessionScope.cancelInFlight(scopedProcessor, 'Editor session ended')
    }
  }, [sessionScope, scopedProcessor])

  useEffect(() => () => {
    if (channelPreviewUrlRef.current) URL.revokeObjectURL(channelPreviewUrlRef.current)
  }, [])

  useEffect(() => registerEditorKeyboardScope(keyboardScopeId), [keyboardScopeId])

  const editorI18n = useI18nOptional()
  const editorI18nRef = useRef(editorI18n)
  editorI18nRef.current = editorI18n
  const commandManagerRef = useRef<CommandManager | null>(null)
  /** 正在进行的 jumpToHistory；非空时忽略新的跳转请求（面板按钮在被逐条倒带期间仍然可点）。 */
  const jumpToHistoryRef = useRef<Promise<void> | null>(null)
  const interactionSessionRef = useRef(new InteractionSessionStore())
  const interactionQueueRef = useRef<InteractionPatchQueue>({
    pending: null,
    frame: null,
    processing: Promise.resolve(),
  })
  if (engine && !commandManagerRef.current) {
    commandManagerRef.current = new CommandManager({
      getDocument: () => runtimeDocumentRef.current,
      applyPatches: async (patches: readonly DocumentPatch[]) => {
        // 会话已结束（provider 卸载 / 文档被替换）时，任何仍在飞行中的异步回调都不许
        // 再改动文档。这里是所有写入路径（execute / undo / redo / workflow）的唯一收口，
        // 因此单点守卫即可覆盖画笔、处理器结果、AI 结果等全部迟到写回。
        sessionScope.assertAlive()
        const previous = runtimeDocumentRef.current
        const next = applyDocumentPatches(previous, patches)
        runtimeDocumentRef.current = next
        setRuntimeDocument(next)
        onDocumentChange?.(next)
        try {
          await engine.applyPatches(patches)
        } catch (error) {
          runtimeDocumentRef.current = previous
          setRuntimeDocument(previous)
          onDocumentChange?.(previous)
          throw error
        }
      },
    })
  }
  if (!engine && commandManagerRef.current) {
    commandManagerRef.current = null
  }

  const refreshHistory = useCallback(() => {
    const manager = commandManagerRef.current
    if (manager) setHistory(manager.getHistoryState())
  }, [])

  // Subscribe to engine selection events
  useEffect(() => {
    if (!engine) {
      return
    }
    const unsubscribe = engine.subscribe('selectionChanged', (payload) => {
      setSelectionState(payload.layerIds)
    })
    if (initialSelectionRef.current.length > 0) engine.setSelection(initialSelectionRef.current)
    return unsubscribe
  }, [engine])

  // Subscribe to engine resize mode changes (Shift+Z toggles it in the UI).
  // The engine stays the single source of truth for `editSize`; only an actual
  // change raises the toast, so mounting never shows one.
  useEffect(() => {
    if (!engine) return
    return engine.subscribe('resizeModeChanged', ({ mode }) => {
      resizeModeRef.current = mode
      setResizeMode(mode)
      setResizeModeNotice((previous) => ({ id: (previous?.id ?? 0) + 1, mode }))
    })
  }, [engine])

  // 交互手势是否正在进行（capture 阶段跟踪）。
  //
  // 为什么需要（FIX-P2-1）：引擎的 `interactionStarted` 也会由**非指针手势**触发 —— 实测方向键会让
  // Leafer 发 `editor.move` → bridge `startNativeInteraction('move')` → `interactionStarted`，而这类
  // 交互**永远等不到** `interactionCommitted`，会在 CommandManager 里留下一个没人收尾的事务
  // （0 补丁、不进 History、画面不变，但会把之后手势的补丁吞进自己并在松手时提交）。
  // 因此只在真正的指针手势期间开交互事务；非指针来源的补丁仍会走 `interactionCommitted` 的原子
  // `execute` 路径，语义不变（见 tests/react/editor-interaction-guard.test.tsx）。
  const pointerGestureActiveRef = useRef(false)
  useEffect(() => {
    const onPointerDown = (): void => { pointerGestureActiveRef.current = true }
    const onPointerUp = (): void => { pointerGestureActiveRef.current = false }
    // capture 阶段：必须在引擎自己的目标处理器之前看到 pointerdown。
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
    }
  }, [])

  // Subscribe to engine interactionCommitted events -> record as commands
  useEffect(() => {
    if (!engine || !commandManagerRef.current) return
    return engine.subscribe('interactionCommitted', (payload) => {
      const manager = commandManagerRef.current
      if (!manager) return
      if (interactionSessionRef.current.current) {
        void manager.appendPatches(payload.patches)
          .then(() => manager.commitInteraction())
          .then(() => {
            interactionSessionRef.current.commit()
            setInteractionSession(null)
            refreshHistory()
          })
          .catch(() => {
            interactionSessionRef.current.cancel()
            setInteractionSession(null)
          })
        return
      }
      const returnsToPointer = Boolean(payload.label?.startsWith('Draw ') && payload.label !== 'Draw text')
      const commit = (): Promise<void> => manager.execute(
        { id: 'engine-interaction', label: payload.label ?? 'Edit', execute: async () => {} },
        payload.patches,
      )
      /*
       * 手势在倒带中途提交时，beginTransaction 会拒绝（历史操作互斥），补丁就永远进不了
       * History——文档改了、历史没有，这正是最难查的失步。等倒带落定后再提交，失败也不
       * 留在无人 await 的 rejection 里。
       */
      const pendingJump = jumpToHistoryRef.current
      const settle = pendingJump === null ? commit() : pendingJump.then(commit, commit)
      void settle
        .then(() => {
          refreshHistory()
          if (returnsToPointer) setActiveToolId('canvasforge.placeholder.pointer')
        })
        .catch(refreshHistory)
    })
  }, [engine, refreshHistory])

  useEffect(() => {
    if (!engine || !commandManagerRef.current) return
    return engine.subscribe('interactionStarted', (payload) => {
      if (interactionSessionRef.current.current) return
      // 只有真正的指针手势才开交互事务：见 pointerGestureActiveRef 的注释。
      if (!pointerGestureActiveRef.current) return
      /*
       * 倒带期间 beginInteraction 会同步抛错（TransactionManager 的 in-flight 守卫）。
       * 这里在引擎的 emit 循环内：异常会打断手势事件分发，后续 interactionCommitted 还会走
       * 到一条注定被拒的 execute，留下一个永不进 History 的编辑。所以直接不开会话。
       */
      if (jumpToHistoryRef.current !== null) return
      const manager = commandManagerRef.current
      if (!manager) return
      const label = payload.mode === 'resize'
        ? translateOptional(editorI18nRef.current, 'editor.history.resizeLayer', 'Resize layer')
        : payload.mode === 'rotate'
          ? translateOptional(editorI18nRef.current, 'editor.history.rotateLayer', 'Rotate layer')
          : translateOptional(editorI18nRef.current, 'editor.history.moveLayer', 'Move layer')
      /*
       * 连续 Transform 合并：同一模式 + 同一批图层在合并窗口内的下一次手势并进
       * 同一条 History entry。窗口判断在 HistoryManager 里，UI 只负责给稳定的合并键。
       */
      const layerKey = payload.layerIds ? [...payload.layerIds].sort().join(',') : ''
      const id = manager.beginInteraction({ label, mergeKey: `transform:${payload.mode}:${layerKey}` })
      setInteractionSession(interactionSessionRef.current.begin({
        id,
        label,
        mode: payload.mode,
        nodeIds: payload.layerIds,
      }))
    })
  }, [engine])

  const setSelection = useCallback(
    (ids: readonly string[]) => {
      setSelectionState(ids)
      if (engine) engine.setSelection(ids)
    },
    [engine],
  )

  const setMaskBrushSettings = useCallback((next: Partial<MaskBrushSettings>) => {
    setMaskBrushSettingsState((current) => ({ ...current, ...next }))
  }, [])
  const setDrawingStyle = useCallback((next: Partial<DrawingStyleSettings>) => {
    setDrawingStyleState((current) => ({ ...current, ...next }))
  }, [])

  const undo = useCallback(() => {
    const manager = commandManagerRef.current
    if (!manager) return
    // 倒带期间 core 会拒绝单步撤销；这里先挡住，免得按钮点出一串未处理的 rejection。
    if (jumpToHistoryRef.current !== null) return
    // 失败也要刷新：撤销可能走了一半（补丁落地、游标没推），面板不能继续显示旧的 currentIndex。
    void manager.undo().then(refreshHistory).catch(refreshHistory)
  }, [refreshHistory])

  const redo = useCallback(() => {
    const manager = commandManagerRef.current
    if (!manager) return
    if (jumpToHistoryRef.current !== null) return
    void manager.redo().then(refreshHistory).catch(refreshHistory)
  }, [refreshHistory])

  /**
   * 跳到某一历史状态。
   *
   * 两件事必须在这里兜住：
   * 1. 冲入的重复点击直接忽略——逐条倒带中间有 await，两次并发 jumpTo 会交错弹栈；
   * 2. 失败也要 refreshHistory()——jumpTo 可能已经走了一半，面板不能继续显示旧的
   *    currentIndex。错误继续抛给调用方，由面板决定怎么提示，不在这里吞掉。
   */
  const jumpToHistory = useCallback(
    async (index: number) => {
      const manager = commandManagerRef.current
      if (!manager) throw new Error('History is not available yet')
      // 重复请求必须拒绝而不是静默返回：调用方（History Panel）把「已解决」当成跳转成功，
      // 静默返回会让最后一次点击看起来完成了，实际文档停在别处。
      if (jumpToHistoryRef.current !== null) throw new Error('A history jump is already in progress')
      const jump = manager.jumpTo(index)
      jumpToHistoryRef.current = jump
      try {
        await jump
      } finally {
        jumpToHistoryRef.current = null
        refreshHistory()
      }
    },
    [refreshHistory],
  )

  const applyPatches = useCallback(
    async (patches: readonly DocumentPatch[], label = 'Edit') => {
      const manager = commandManagerRef.current
      if (!manager) return
      await manager.execute({
        id: 'runtime-patch',
        label,
        execute: async () => {},
      }, patches)
      refreshHistory()
    },
    [refreshHistory],
  )

  useEffect(() => {
    onApplyPatchesReady?.(applyPatches)
    return () => onApplyPatchesReady?.(null)
  }, [applyPatches, onApplyPatchesReady])

  const applyTransientPatches = useCallback(async (patches: readonly DocumentPatch[]) => {
    const manager = commandManagerRef.current
    if (!manager) return
    await manager.applyTransient(patches)
  }, [])


  // Undo/Redo 会把文档回退到选区资产加入之前的快照；选区本身不进 History，
  // 因此把同一份会话资产重新挂回，保证 pixelSelection 仍可解析。
  useEffect(() => {
    const selection = confirmedSelection
    const cached = selectionAssetRef.current
    if (!selection || selection.scope !== 'document' || !cached) return
    if (cached.documentId !== runtimeDocument.id) return
    if (runtimeDocument.assets[cached.assetId]) return
    void applyTransientPatches([{
      op: 'add',
      path: ['assets', cached.assetId],
      value: cached.asset,
    }]).catch(() => {})
  }, [applyTransientPatches, confirmedSelection, runtimeDocument])

  const applyProcessorResult = useCallback(
    async (layerId: string, result: AssetResult, label = 'Apply processed image', options?: ProcessorResultPatchOptions, target?: ProcessorResultTarget) => {
      const manager = commandManagerRef.current
      if (!manager) return
      const baseDocument = runtimeDocumentRef.current
      if (target) assertProcessorResultTarget(baseDocument, layerId, target)
      const { patches } = await createProcessorResultPatches(baseDocument, layerId, result, options)
      if (runtimeDocumentRef.current !== baseDocument) {
        throw new Error('Document changed while preparing the processor result; result was discarded')
      }
      if (target) assertProcessorResultTarget(runtimeDocumentRef.current, layerId, target)
      await manager.executeWorkflow({
        id: 'processor-result',
        label,
        execute: async () => {},
      }, patches, { kind: 'ai-result', source: 'editor-agent', baseRevision: baseDocument.metadata.revision ?? 0 })
      refreshHistory()
    },
    [refreshHistory],
  )

  const clearChannelPreview = useCallback(() => {
    if (channelPreviewUrlRef.current) URL.revokeObjectURL(channelPreviewUrlRef.current)
    channelPreviewUrlRef.current = null
    setChannelPreviewState(null)
  }, [channelPreview, engine])

  const setChannelPreview = useCallback((layerId: string, channels: readonly ImageChannel[], result: AssetResult, target: ProcessorResultTarget) => {
    if (!isProcessorResultTargetCurrent(runtimeDocumentRef.current, layerId, target)) return
    if (channelPreviewUrlRef.current) URL.revokeObjectURL(channelPreviewUrlRef.current)
    const url = URL.createObjectURL(result.blob)
    channelPreviewUrlRef.current = url
    setChannelPreviewState({ layerId, channels: [...channels], source: url, result, target })
  }, [])

  const beginInteraction = useCallback(
    (label = 'Edit', options?: { mode?: InteractionMode; nodeIds?: readonly string[] }) => {
      const queue = interactionQueueRef.current
      queue.pending = null
      if (queue.frame !== null) cancelScheduledFrame(queue.frame)
      queue.frame = null
      const id = commandManagerRef.current?.beginInteraction({ label })
      if (id) setInteractionSession(interactionSessionRef.current.begin({ id, label, ...options }))
      return id
    },
    [],
  )

  const appendInteractionPatches = useCallback(
    (patches: readonly DocumentPatch[]) => {
      if (patches.length === 0) return Promise.resolve()
      const queue = interactionQueueRef.current
      queue.pending = patches.map((patch) => structuredClone(patch))
      interactionSessionRef.current.update(patches)
      if (queue.frame === null) {
        queue.frame = scheduleFrame(() => {
        queue.frame = null
          void flushInteractionPatches(queue, commandManagerRef.current)
        })
      }
      return queue.processing
    },
    [],
  )

  const commitInteraction = useCallback(async () => {
    const queue = interactionQueueRef.current
    if (queue.frame !== null) {
      cancelScheduledFrame(queue.frame)
      queue.frame = null
    }
    await flushInteractionPatches(queue, commandManagerRef.current)
    await commandManagerRef.current?.commitInteraction()
    interactionSessionRef.current.commit()
    setInteractionSession(null)
    refreshHistory()
  }, [refreshHistory])

  const cancelInteraction = useCallback(async () => {
    const queue = interactionQueueRef.current
    if (queue.frame !== null) {
      cancelScheduledFrame(queue.frame)
      queue.frame = null
    }
    queue.pending = null
    await queue.processing
    await commandManagerRef.current?.cancelInteraction()
    interactionSessionRef.current.cancel()
    setInteractionSession(null)
    refreshHistory()
  }, [refreshHistory])

  /**
   * 是否有交互事务正开着（只读；FIX-P2-1）。
   * `commandManagerRef.current` 为空（引擎/会话未就绪）时按"没有事务"处理。
   */
  const hasOpenInteraction = useCallback(() => commandManagerRef.current?.hasOpenTransaction() ?? false, [])

  const deleteSelection = useCallback(async () => {
    if (selection.length === 0) return
    await applyPatches(createDeleteLayerPatches(runtimeDocumentRef.current, selection), 'Delete layer')
    setSelection([])
  }, [applyPatches, selection, setSelection])

  /*
   * 快捷键分发：键位来自 ActionDescriptor（与菜单同一份描述，见 src/react/actions）。
   *
   * 早先这里手写了第二张键位表（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y / Cmd+A / Cmd+Shift+I / Cmd+D），
   * 结果是菜单改键位、这里不改就失效，反过来也一样。现在只认注册表：
   * 「这个组合键属于哪个动作」由 findShortcutAction 回答，能跑就跑同一个 run()。
   *
   * 仍在捕获阶段：画布/运行时控件与浏览器自身会抢 Delete、Cmd+A 这类按键，
   * 冒泡阶段再处理就只能拿到"已经被别人吃掉"的事件。
   */
  const shortcutRegistry = actionRegistry ?? getDefaultActionRegistry()
  const shortcutPlatform = useMemo(() => detectShortcutPlatform(), [])
  const contextRef = useRef<EditorContextValue | null>(null)

  useEffect(() => {
    function reportFailure(error: unknown, actionId: string): void {
      if (onActionError) {
        onActionError(error, actionId)
        return
      }
      console.error('[canvasforge] shortcut "' + actionId + '" failed', error)
    }

    function onKeyDown(e: KeyboardEvent): void {
      if (!isActiveEditorKeyboardScope(keyboardScopeId)) return
      /* 更靠前的捕获监听已经把这次按键处理掉了：再跑一遍就是一次按键两个动作。 */
      if (e.defaultPrevented) return
      if (isResizeModeShortcut(e)) {
        // Only the foreground keyboard scope toggles its own engine, so a nested
        // mask editor never changes the main workspace mode (or vice versa).
        e.preventDefault()
        engine?.setResizeMode?.(nextResizeMode(resizeModeRef.current))
        return
      }
      /* 按住不放的自动重复丢弃：撤销按一次撤一次，长按不该连撤二十步（与菜单栏一致）。 */
      if (e.repeat) return
      const context = contextRef.current
      /*
       * 文本录入里不劫持编辑/选区快捷键（输入的 Cmd+A / Cmd+Z 属于输入框自己）；
       * 只拦住 ⌘/Ctrl+D —— 浏览器会把它变成「添加收藏」，用户看到的是凭空冒出的书签。
       * 这条判定按按键做、不按命中的动作 id：Host 换掉 select.deselect 之后，
       * 书签对话框不该重新冒出来。
       */
      if (isTextEntryTarget(e.target)) {
        if (isBookmarkGesture(e, shortcutPlatform)) e.preventDefault()
        return
      }
      if (context !== null) {
        /* 门禁交给查找：禁用的候选不该遮住后面同键位、但确实可用的动作。 */
        const action = findShortcutAction(shortcutRegistry.list(), e, shortcutPlatform, (candidate) =>
          isActionEnabled(candidate, context),
        )
        if (action !== undefined) {
          e.preventDefault()
          void runAction(action, context).catch((error: unknown) => reportFailure(error, action.id))
          return
        }
      }
      /*
       * 没有可执行的动作，但这个键位确实被某个禁用动作占着：选区类按键（⌘A / ⇧⌘I）
       * 不能交还给浏览器——⌘A 会把整页文字高亮，「反选」也没有原生对应物。
       * 其余按键（空历史下的 ⌘Z、⌘Y）让原生行为照旧：抢了却什么都不做才是静默失败。
       */
      const disabled = context === null ? undefined : findShortcutAction(shortcutRegistry.list(), e, shortcutPlatform)
      if (disabled !== undefined && disabled.group === 'select') {
        e.preventDefault()
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !isEditableTarget(e.target) && !isLassoDraftKeyboardActive()) {
        e.preventDefault()
        void deleteSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [deleteSelection, engine, keyboardScopeId, onActionError, shortcutPlatform, shortcutRegistry])

  /**
   * Selection Draft 操作面。`begin` 生成单调 requestId（迟到结果据此被取代），
   * `confirm` 只写**一笔**补丁（选区 → 图层遮罩），并同步 `pixelSelection`。
   */
  const selectionDraftActions = useMemo<SelectionDraftActions>(() => ({
    begin(target, base) {
      selectionRequestRef.current += 1
      const snapshot = { ...target, requestId: `selection-${selectionRequestRef.current}` }
      dispatchSelectionDraft({ type: 'begin', target: snapshot, base })
      return snapshot
    },
    incoming(payload) {
      dispatchSelectionDraft({ type: 'incoming', ...payload })
    },
    computed(token, coverage) {
      dispatchSelectionDraft({ type: 'computed', token, coverage })
    },
    computeFailed(token) {
      dispatchSelectionDraft({ type: 'compute-failed', token })
    },
    previewMarquee(payload) {
      dispatchSelectionDraft({ type: 'marquee', coverage: payload.coverage, base: payload.base })
    },
    base(coverage) {
      dispatchSelectionDraft({ type: 'base', coverage, ready: true })
    },
    setOperation(operation) {
      dispatchSelectionDraft({ type: 'operation', operation })
    },
    getSelectionOperation() {
      return selectionDraftRef.current.operation
    },
    setRefinement(refinement) {
      dispatchSelectionDraft({ type: 'refinement', refinement })
    },
    async confirm() {
      // 直接从**当前 draft 状态**取载荷：确认按钮只是"把预览落成文档"，
      // 不依赖 reducer 的 confirmed 中间态（那需要多一帧），因此这里读 ref 即可。
      const state = selectionDraftRef.current
      if (state.status !== 'preview' || !state.coverage || !state.target) return
      const current = getCurrentDocument()
      const isMaskScope = state.target.layerId !== DOCUMENT_SCOPE_LAYER_ID
      const label = translateOptional(editorI18nRef.current, 'editor.selection.history.confirm', 'Confirm selection')
      if (isMaskScope) {
        // SEL-DOC-01 rev3：编辑目标 = 蒙版缩略图 ⇒ Confirm 写入该图层蒙版（复用核心
        // `createSelectionMaskPatches`）；选区资产 + 蒙版补丁合成**一次** applyPatches ⇒ 主 History 一笔。
        const payload = createMaskSelectionConfirmPayload({
          document: current,
          layerId: state.target.layerId,
          coverage: state.coverage,
          dataUrl: coverageToPngDataUrl(state.coverage),
        })
        if (payload.error || payload.maskPatches.length === 0) return
        setPixelSelection({ definition: payload.definition })
        setConfirmedSelection({ layerId: state.target.layerId, scope: 'mask', assetId: payload.assetId, coverage: state.coverage })
        // 先清 draft 再提交（提交可能较慢），下一次拖拽立刻能开始。
        dispatchSelectionDraft({ type: 'cancel' })
        await applyPatches([payload.assetPatch, ...payload.maskPatches], label)
        return
      }
      // content（默认）：确认 = 把**文档级**覆盖度作为文档资产写入（灰度 PNG），并同步 pixelSelection；
      // **不**自动生成图层蒙版。载荷构造是纯函数（`createDocumentSelectionConfirmPayload`），
      // 只产出 `assets/<documentId>:selection` 一条补丁 ⇒ 主 History 恰好一笔。
      const { assetId, asset: payloadAsset, definition, patch } = createDocumentSelectionConfirmPayload({
        document: current,
        coverage: state.coverage,
        dataUrl: coverageToPngDataUrl(state.coverage),
        assetExists: Boolean(current.assets[documentSelectionAssetId(current.id)]),
      })
      // 文档级选区不写 `sourceLayerId`（选区不属于任何图层）。
      setPixelSelection({ definition })
      // 同步缓存：下一次 Marquee 的 base 可立即使用（无需再解码）。
      setConfirmedSelection({ layerId: DOCUMENT_SCOPE_LAYER_ID, scope: 'document', assetId, coverage: state.coverage })
      // 选区是工具状态，不写 History；资产只做会话解析，随后续 Undo 重新挂回。
      selectionAssetRef.current = { documentId: current.id, assetId, asset: payloadAsset }
      dispatchSelectionDraft({ type: 'cancel' })
      await applyTransientPatches([patch])
    },
    cancel() {
      dispatchSelectionDraft({ type: 'cancel' })
    },
    invalidate() {
      dispatchSelectionDraft({ type: 'invalidate' })
    },
  }), [applyPatches, getCurrentDocument])

  /**
   * CUT-07：应用裁切草稿 ⇒ 一次性（一笔 History）写 canvas/图层 transform/guides，
   * 然后清空文档级选区/草稿并触发视口 fit（fit 由 canvas-viewport 监听画布尺寸变化完成）。
   * 原地/越界 ⇒ 不产生历史，只在裁切参数栏显示提示。
   */
  const closeSelectionRefine = useCallback((): void => {
    setSelectionRefineSession(null)
  }, [])

  const beginSelectionRefine = useCallback((): boolean => {
    const current = getCurrentDocument()
    const confirmed = confirmedSelection
    if (!confirmed) {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.refine.noSelection')
      return false
    }
    const candidateIds = [editTarget?.layerId, ...selection].filter((id): id is string => typeof id === 'string')
    const layer = candidateIds.map((id) => current.layers[id]).find((value) => value?.type === 'image' && !value.locked)
    if (layer?.type !== 'image') {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.refine.noLayer')
      return false
    }
    const baseCoverage = confirmed.scope === 'document'
      ? confirmed.coverage
      : resampleLayerCoverageToDocumentSpace({
        document: current,
        layerId: confirmed.layerId,
        assetId: confirmed.assetId,
        coverage: confirmed.coverage,
      })
    if (!baseCoverage) {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.refine.noSelection')
      return false
    }
    const asset = current.assets[layer.assetId]
    setSelectionRefineSession({
      token: ++selectionRefineTokenRef.current,
      documentId: current.id,
      layerId: layer.id,
      sourceAssetId: layer.assetId,
      selectionAssetId: confirmed.scope === 'document' ? confirmed.assetId : documentSelectionAssetId(current.id),
      sourceRevision: asset?.checksum ?? '',
      baseCoverage,
    })
    setSelectionNoticeKey(null)
    return true
  }, [confirmedSelection, editTarget, getCurrentDocument, selection, setSelectionNoticeKey])

  /** 选区内容移动后同步平移选区覆盖度；只更新会话选区资产，不写 History。 */
  const translateSelection = useCallback(async (offset: { x: number; y: number }): Promise<boolean> => {
    const selection = confirmedSelection
    if (!selection || selection.scope !== 'document' || (offset.x === 0 && offset.y === 0)) return false
    const { width, height, coverage } = selection.coverage
    const moved = new Uint8Array(width * height)
    for (let y = 0; y < height; y += 1) {
      const sourceY = y - Math.round(offset.y)
      if (sourceY < 0 || sourceY >= height) continue
      for (let x = 0; x < width; x += 1) {
        const sourceX = x - Math.round(offset.x)
        if (sourceX < 0 || sourceX >= width) continue
        moved[y * width + x] = coverage[sourceY * width + sourceX] ?? 0
      }
    }
    const next = { width, height, coverage: moved } satisfies SelectionRaster
    const current = getCurrentDocument()
    const existing = current.assets[selection.assetId]
    const asset = {
      ...(existing ?? {
        id: selection.assetId,
        kind: 'image' as const,
        mimeType: 'image/png',
        width,
        height,
        source: { kind: 'data' as const, data: '' },
      }),
      width,
      height,
      source: { kind: 'data' as const, data: coverageToPngDataUrl(next) },
    }
    await applyTransientPatches([{
      op: existing ? 'replace' : 'add',
      path: ['assets', selection.assetId],
      value: asset,
    }])
    selectionAssetRef.current = { documentId: current.id, assetId: selection.assetId, asset }
    setConfirmedSelection({ ...selection, coverage: next })
    return true
  }, [applyTransientPatches, confirmedSelection, getCurrentDocument])

  const applySelectionCoverage = useCallback(async (coverage: SelectionRaster, label = 'Refine selection edge'): Promise<boolean> => {
    if (coverage.width <= 0 || coverage.height <= 0) return false
    const current = getCurrentDocument()
    const { assetId, definition, patch } = createDocumentSelectionConfirmPayload({
      document: current,
      coverage,
      dataUrl: coverageToPngDataUrl(coverage),
      assetExists: Boolean(current.assets[documentSelectionAssetId(current.id)]),
    })
    setPixelSelection({ definition })
    setConfirmedSelection({ layerId: DOCUMENT_SCOPE_LAYER_ID, scope: 'document', assetId, coverage })
    setSelectionRefineSession(null)
    await applyPatches([patch], label)
    return true
  }, [applyPatches, getCurrentDocument, setPixelSelection])

  useEffect(() => {
    if (!selectionRefineSession) return
    const current = runtimeDocumentRef.current
    const layer = current.layers[selectionRefineSession.layerId]
    if (current.id !== selectionRefineSession.documentId || layer?.type !== 'image' || layer.assetId !== selectionRefineSession.sourceAssetId) {
      setSelectionRefineSession(null)
      return
    }
    if (!selection.includes(selectionRefineSession.layerId)) setSelectionRefineSession(null)
  }, [runtimeDocument, selection, selectionRefineSession])

  /**
   * WARP-02：进入局部网格变形。
   *
   * 目标取当前编辑目标图层（与 Selection 精修同一套解析规则），失败时给出可感知的提示 key，
   * 不静默失败。进入后只创建草稿，**不写**文档与图层 transform。
   */
  const beginWarp = useCallback((): boolean => {
    const current = getCurrentDocument()
    const candidateIds = [editTarget?.layerId, ...selection].filter((id): id is string => typeof id === 'string')
    const layerId = candidateIds.find((id) => current.layers[id]?.type === 'image')
    const entry = createWarpEntry(current, layerId)
    if (!entry.ok) {
      const reasonKey: Record<string, string> = {
        noLayer: 'editor.warp.notice.selectControl',
        notImage: 'editor.warp.notice.selectControl',
        locked: 'editor.warp.notice.controlLocked',
        noAsset: 'editor.warp.notice.failed',
        noDimension: 'editor.warp.notice.failed',
        svgSource: 'editor.warp.notice.failed',
      }
      /*
       * 两个会话的入口提示都渲染在同一条参数栏里，旧提示不会被 reducer 自动清。
       * 新失败必须先清掉另一侧的提示，否则「最新一次失败」可能被一条更老的提示盖住，
       * 用户看到的理由与刚才点的菜单项对不上。
       */
      /* 只清「入口提示」：另一侧若正开着草稿，它的 noticeKey 可能是 applyFailed 的原因。 */
            setTextureState((state) => (
        state.status === 'idle' || state.status === 'applied'
          ? textureSessionReducer(state, { type: 'notice', noticeKey: null })
          : state
      ))
      setWarpState((state) => warpSessionReducer(state, {
        type: 'notice',
        noticeKey: reasonKey[entry.reason] ?? 'editor.warp.notice.failed',
      }))
      return false
    }
    setWarpControlId(null)
    setWarpState(warpSessionReducer(initialWarpSessionState, {
      type: 'begin',
      identity: entry.identity,
      draft: entry.draft,
    }))
    return true
  }, [editTarget, getCurrentDocument, selection])

  const cancelWarp = useCallback((): void => {
    setWarpControlId(null)
    setWarpState(warpSessionReducer(initialWarpSessionState, { type: 'cancel' }))
  }, [])

  /**
   * WARP-02：应用草稿 → 一笔 History。
   *
   * 失败保留草稿（用户不必重新拖），并把失败原因写进 `noticeKey`。
   * 真正的 revision 双检与 Processor 调用在 `applyWarpDraft` 里（已有单测覆盖）。
   */
  const applyWarp = useCallback(async (): Promise<boolean> => {
    if (!canApplyWarpSession(warpState)) return false
    const baseDocument = runtimeDocumentRef.current
    setWarpState((state) => warpSessionReducer(state, { type: 'beginApply' }))
    const outcome = await applyWarpDraft(warpState, scopedProcessor, {
      currentRevision: () => baseDocument.metadata.revision ?? 0,
      readAsset: async (assetId) => {
        const asset = baseDocument.assets[assetId]
        const source = asset?.source
        if (!asset || !source || source.kind !== 'data') return undefined
        const response = await fetch(source.data)
        const blob = await response.blob()
        return {
          blob,
          width: asset.width ?? 0,
          height: asset.height ?? 0,
          mimeType: asset.mimeType,
        }
      },
      commit: async (layerId, result, label) => {
        await applyProcessorResult(layerId, result, label)
      },
    })
    if (!outcome.ok) {
      // 保留可诊断的失败原因：静默吞掉会让"应用没反应"变成不可排查的问题。
      // 只记录原因码与结构化消息，不记录像素或用户内容。
      console.warn('[warp] apply failed', outcome.reason, outcome.message ?? '')
      setWarpState((state) => warpSessionReducer(state, {
        type: 'applyFailed',
        noticeKey: outcome.reason === 'unsupported' ? 'editor.warp.notice.failed' : 'editor.warp.notice.apply',
      }))
      return false
    }
    setWarpControlId(null)
    setWarpState((state) => warpSessionReducer(state, { type: 'applied' }))
    return true
  }, [applyProcessorResult, scopedProcessor, warpState])

  // WARP-02：切文档/换图层/源资产被替换后草稿必须作废，否则结果会写到另一张图上。
  useEffect(() => {
    if (warpState.status !== 'editing') return
    if (!isWarpTargetAlive(warpState, runtimeDocumentRef.current)) {
      setWarpControlId(null)
      setWarpState((state) => warpSessionReducer(state, { type: 'targetChanged' }))
    }
  }, [runtimeDocument, selection, warpState])

  /**
   * TEX-01：进入对象贴图。
   *
   * 目标取当前编辑目标图层；纹理由调用方给出（Playground 用内置纹理，
   * 产品宿主将来从素材库选）。失败给出可感知提示，不静默。
   */
  const beginTexture = useCallback((texture: { assetId: string; revision: string }): boolean => {
    const current = getCurrentDocument()
    const candidateIds = [editTarget?.layerId, ...selection].filter((id): id is string => typeof id === 'string')
    const layerId = candidateIds.find((id) => current.layers[id]?.type === 'image')
    if (!layerId) {
      setWarpState((state) => (
        state.status === 'idle' || state.status === 'applied'
          ? warpSessionReducer(state, { type: 'notice', noticeKey: null })
          : state
      ))
      setTextureState((state) => textureSessionReducer(state, { type: 'notice', noticeKey: 'editor.texture.notice.noLayer' }))
      return false
    }
    const asset = current.assets[texture.assetId]
    const width = asset?.width ?? 0
    const height = asset?.height ?? 0
    if (!(width > 0 && height > 0)) {
      setWarpState((state) => (
        state.status === 'idle' || state.status === 'applied'
          ? warpSessionReducer(state, { type: 'notice', noticeKey: null })
          : state
      ))
      setTextureState((state) => textureSessionReducer(state, { type: 'notice', noticeKey: 'editor.texture.notice.failed' }))
      return false
    }
    const entry = createTextureEntry(current, layerId, {
      assetId: texture.assetId,
      revision: texture.revision,
      width,
      height,
    })
    if (!entry.ok) {
      const reasonKey: Record<string, string> = {
        noLayer: 'editor.texture.notice.noLayer',
        notImage: 'editor.texture.notice.noLayer',
        locked: 'editor.texture.notice.locked',
        noSourceAsset: 'editor.texture.notice.failed',
        svgSource: 'editor.texture.notice.svgSource',
        missingDimension: 'editor.texture.notice.failed',
      }
      setWarpState((state) => (
        state.status === 'idle' || state.status === 'applied'
          ? warpSessionReducer(state, { type: 'notice', noticeKey: null })
          : state
      ))
      setTextureState((state) => textureSessionReducer(state, {
        type: 'notice',
        noticeKey: reasonKey[entry.reason] ?? 'editor.texture.notice.failed',
      }))
      return false
    }
    setTextureState(textureSessionReducer(initialTextureSessionState, {
      type: 'begin',
      identity: entry.identity,
      draft: entry.draft,
    }))
    return true
  }, [editTarget, getCurrentDocument, selection])

  /**
   * 选择纹理后：注册资产（如需要）并开启贴图会话。
   *
   * 放在 provider：图层右键与画布右键都要走这条路径，避免两处各写一遍而分叉。
   */
  const applyTexturePickerSelection = useCallback(async (selection: { assetId: string; revision: string; dataUrl?: string }): Promise<void> => {
    setTexturePickerOpen(false)
    const current = getCurrentDocument()
    // 内置纹理可能还没注册进文档：先确保资产存在，否则 beginTexture 会因找不到尺寸失败。
    if (!current.assets[selection.assetId]) ensureBuiltinTextureAsset(current as never)
    if (selection.dataUrl) {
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
  const closeTexturePicker = useCallback((): void => { setTexturePickerOpen(false) }, [])


  const cancelTexture = useCallback((): void => {
    setTextureState(textureSessionReducer(initialTextureSessionState, { type: 'cancel' }))
  }, [])

  /**
   * TEX-01：应用贴图草稿 → 一笔 History。
   *
   * 失败保留草稿；revision 双检与处理器调用在 `applyTextureDraft` 内（已有单测）。
   */
  const applyTexture = useCallback(async (): Promise<boolean> => {
    if (!hasTextureChange(textureState)) return false
    const baseDocument = runtimeDocumentRef.current
    setTextureState((state) => textureSessionReducer(state, { type: 'beginApply' }))
    const outcome = await applyTextureDraft(textureState, scopedProcessor, {
      currentRevision: () => baseDocument.metadata.revision ?? 0,
      readAsset: async (assetId) => {
        const asset = baseDocument.assets[assetId]
        const source = asset?.source
        if (!asset || !source || source.kind !== 'data') return undefined
        const response = await fetch(source.data)
        return {
          blob: await response.blob(),
          width: asset.width ?? 0,
          height: asset.height ?? 0,
          mimeType: asset.mimeType,
        }
      },
      commit: async (layerId, result, label) => {
        await applyProcessorResult(layerId, result, label)
      },
    })
    if (!outcome.ok) {
      console.warn('[texture] apply failed', outcome.reason, outcome.message ?? '')
      setTextureState((state) => textureSessionReducer(state, {
        type: 'applyFailed',
        noticeKey: outcome.reason === 'unsupported' ? 'editor.texture.notice.failed' : 'editor.texture.notice.apply',
      }))
      return false
    }
    setTextureState((state) => textureSessionReducer(state, { type: 'applied' }))
    return true
  }, [applyProcessorResult, scopedProcessor, textureState])

  const applyCrop = useCallback(async (): Promise<boolean> => {
    if (!cropFrame) return false
    const current = getCurrentDocument()
    const result = createCropPatches(current, cropFrame)
    if (!result.applied) {
      setCropNoticeKey(result.reason === 'in-place'
        ? 'tool.canvasforge.builtin.crop.inPlace'
        : 'tool.canvasforge.builtin.crop.invalid')
      return false
    }
    await applyPatches(result.patches as never, 'Crop')
    setCropFrame(null)
    setCropNoticeKey(null)
    // 文档级选区资产尺寸已不匹配 ⇒ 清空；未确认 draft 一律丢弃。
    setSelection([])
    setPixelSelection(undefined)
    selectionDraftActions.invalidate()
    return true
  }, [applyPatches, cropFrame, getCurrentDocument, selectionDraftActions, setPixelSelection, setSelection])

  const cancelCrop = useCallback((): void => {
    setCropFrame(null)
    setCropNoticeKey(null)
    /*
     * Trim 模式共用一个 `cropFrame`：只清框不退出 Trim，会让参数栏停在 Trim 模式却没有草稿，
     * 之后按 Enter 走到 `applyTrim()` 拿 null 静默失败。Escape 的既有语义就是两个都退，
     * 菜单里的「取消裁切」必须与之等价。
     */
    setTrimEditing(false)
    setTrimNoticeKey(null)
  }, [])

  /** CUT-07-TRIM-01：写入/更新 Trim 元数据（只改 extensionData，不动画布/图层）。 */
  const applyTrim = useCallback(async (): Promise<boolean> => {
    if (!cropFrame) return false
    const result = createTrimPatches(getCurrentDocument(), cropFrame)
    if (!result.applied) {
      setTrimNoticeKey(result.reason === 'in-place'
        ? 'tool.canvasforge.builtin.crop.trimInPlace'
        : 'tool.canvasforge.builtin.crop.trimInvalid')
      return false
    }
    await applyPatches(result.patches as never, 'Trim')
    setCropFrame(null)
    setTrimEditing(false)
    setTrimNoticeKey(null)
    return true
  }, [applyPatches, cropFrame, getCurrentDocument])

  const clearTrim = useCallback(async (): Promise<boolean> => {
    const result = createClearTrimPatches(getCurrentDocument())
    if (!result.applied) return false
    await applyPatches(result.patches as never, 'Clear trim')
    setCropFrame(null)
    setTrimEditing(false)
    setTrimNoticeKey(null)
    return true
  }, [applyPatches, getCurrentDocument])

  const convertTrim = useCallback(async (): Promise<boolean> => {
    const current = getCurrentDocument()
    const draft = cropFrame ?? readTrim(current)
    const result = createConvertTrimPatches(current, draft ?? undefined)
    if (!result.applied) {
      setTrimNoticeKey('tool.canvasforge.builtin.crop.trimInvalid')
      return false
    }
    await applyPatches(result.patches as never, 'Crop')
    setCropFrame(null)
    setTrimEditing(false)
    setTrimNoticeKey(null)
    setSelection([])
    setPixelSelection(undefined)
    selectionDraftActions.invalidate()
    return true
  }, [applyPatches, cropFrame, getCurrentDocument, selectionDraftActions, setPixelSelection, setSelection])

  // 切到其它工具 ⇒ 丢弃未应用草稿（无残留）；已保存的文档级 Trim 元数据保留。
  useEffect(() => {
    if (activeToolId === 'canvasforge.builtin.crop') return
    setCropFrame((current) => (current ? null : current))
    setCropNoticeKey((current) => (current ? null : current))
    setTrimEditing(false)
    setTrimNoticeKey((current) => (current ? null : current))
  }, [activeToolId])

  /**
   * CUT-05：调用 Provider 生成候选，只写入 Selection Draft 预览（不写 History、不覆盖已确认选区）。
   * 新请求取消旧请求；abort / 旧 seq / documentId+revision 变化一律丢弃结果并给出可见状态。
   */
  const runObjectSelection = useCallback((prompt: ObjectSelectionPrompt): void => {
    void (async () => {
      const provider = objectProvidersRef.current.find((candidate) => candidate.id === objectSelectionRef.current.providerId)
      const sequence = objectRequestSeqRef.current + 1
      objectRequestSeqRef.current = sequence
      objectAbortRef.current?.abort()
      if (!provider) {
        setObjectSelection((current) => ({ ...current, status: 'unavailable', message: 'no-provider' }))
        return
      }
      const controller = new AbortController()
      objectAbortRef.current = controller
      const current = getCurrentDocument()
      const target = editTargetRef.current
      const scopeKind = target?.kind === 'mask' ? 'this-layer' : 'all-layers'
      const layerIds = scopeKind === 'all-layers'
        ? current.rootLayerIds
        : (target?.layerId ? [target.layerId] : [])
      const documentId = current.id
      const revision = `${objectSelectionRevision(current)}|${target?.layerId ?? ''}|${target?.kind ?? ''}`
      if (!provider.supports({ documentId, revision, scope: { kind: scopeKind, layerIds } })) {
        setObjectSelection((state) => ({ ...state, status: 'unavailable', message: 'unsupported' }))
        return
      }
      setObjectSelection((state) => ({ ...state, status: 'running', confidence: undefined, model: undefined, message: undefined }))
      const resolver = {
        loadAsset: async (assetId: string) => {
          const asset = getCurrentDocument().assets[assetId]
          const url = resolveDocumentAssetUrl(asset)
          if (!url) return undefined
          try {
            const response = await fetch(url)
            if (!response.ok) return undefined
            const pixels = await decodeSelectionPixels(await response.blob())
            return { width: pixels.width, height: pixels.height, data: pixels.data }
          } catch {
            return undefined
          }
        },
        loadDataUrl: async (dataUrl: string) => {
          try {
            const response = await fetch(dataUrl)
            if (!response.ok) return undefined
            const pixels = await decodeSelectionPixels(await response.blob())
            return { width: pixels.width, height: pixels.height, data: pixels.data }
          } catch {
            return undefined
          }
        },
      }
      try {
        const { images, maskImages, layerImages } = await prepareWandCompositionAssets(
          current,
          resolver,
          scopeKind === 'this-layer' ? layerIds : undefined,
        )
        const composed = await composeDocumentImage({
          document: current,
          images,
          maskImages,
          layerImages,
          layerIds: scopeKind === 'this-layer' ? layerIds : undefined,
        })
        const result = await provider.select({
          documentId,
          revision,
          scope: { kind: scopeKind, layerIds },
          image: composed.image,
          prompt,
        }, controller.signal)
        // FIX-OBJECT-RACE：**被替代**的请求（seq 已变化）一律静默丢弃——新请求拥有状态，
        // 旧请求即使忽略 abort 成功返回，也不得把 running/ready/failed 覆盖回旧状态。
        if (sequence !== objectRequestSeqRef.current) return
        const discard = objectSelectionDiscardReason({
          aborted: controller.signal.aborted,
          requestSeq: sequence,
          currentSeq: objectRequestSeqRef.current,
          requestRevision: `${objectSelectionRevision(getCurrentDocument())}|${editTargetRef.current?.layerId ?? ''}|${editTargetRef.current?.kind ?? ''}`,
          currentRevision: revision,
        })
        if (discard) {
          setObjectSelection((state) => ({ ...state, status: discard, message: undefined }))
          return
        }
        if (getCurrentDocument().id !== documentId) {
          setObjectSelection((state) => ({ ...state, status: 'expired' }))
          return
        }
        if (!result.ok) {
          if (sequence !== objectRequestSeqRef.current) return
          setObjectSelection((state) => ({
            ...state,
            status: result.failure.kind === 'low-confidence' ? 'low-confidence' : result.failure.kind,
            message: result.failure.message,
          }))
          return
        }
        const preview = createObjectSelectionDraftPreview({
          document: current,
          editTarget: editTargetRef.current,
          coverage: result.candidate.coverage,
        })
        selectionDraftActions.begin(preview.target)
        selectionDraftActions.base(preview.base)
        selectionDraftActions.previewMarquee({ coverage: preview.coverage, base: preview.base })
        const confidence = result.candidate.confidence
        setObjectSelection((state) => ({
          ...state,
          status: classifyObjectSelectionConfidence(confidence, objectSelectionRef.current.confidenceThreshold),
          confidence,
          model: result.candidate.source.model,
          message: undefined,
        }))
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('[object-selection] failed', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
        // FIX-OBJECT-RACE：旧请求的迟到 reject 不得把新请求的 ready 覆盖成 failed。
        if (sequence !== objectRequestSeqRef.current) return
        const aborted = controller.signal.aborted
        setObjectSelection((state) => ({
          ...state,
          status: aborted ? 'cancelled' : 'failed',
          message: error instanceof Error ? error.message : 'provider-failed',
        }))
      }
    })()
  }, [getCurrentDocument, selectionDraftActions])

  const objectSelectionActions = useMemo<ObjectSelectionActions>(() => ({
    setProviderId: (providerId) => {
      objectAbortRef.current?.abort()
      objectAbortRef.current = null
      objectRequestSeqRef.current += 1
      selectionDraftActions.cancel()
      setObjectSelection((state) => ({
        ...state,
        providerId,
        status: providerId ? 'idle' : 'unavailable',
        confidence: undefined,
        model: undefined,
        message: undefined,
      }))
    },
    setPrompt: (prompt) => setObjectSelection((state) => ({ ...state, prompt })),
    setConfidenceThreshold: (threshold) => {
      const next = Number.isFinite(threshold) ? Math.max(0, Math.min(1, threshold)) : OBJECT_SELECTION_CONFIDENCE_THRESHOLD
      setObjectSelection((state) => (
        state.confidence === undefined || (state.status !== 'ready' && state.status !== 'low-confidence')
          ? { ...state, confidenceThreshold: next }
          : { ...state, confidenceThreshold: next, status: classifyObjectSelectionConfidence(state.confidence, next) }
      ))
    },
    run: (prompt) => runObjectSelection(prompt),
    cancel: () => {
      objectRequestSeqRef.current += 1
      objectAbortRef.current?.abort()
      setObjectSelection((state) => ({ ...state, status: 'cancelled' }))
    },
  }), [runObjectSelection])

  // 切换到非 object 模式：取消在飞请求并丢弃候选 draft（已确认选区保留）。
  const previousSelectionModeRef = useRef<SelectionMode>(selectionMode)
  useEffect(() => {
    const previous = previousSelectionModeRef.current
    previousSelectionModeRef.current = selectionMode
    if (previous === 'object' && selectionMode !== 'object') {
      objectRequestSeqRef.current += 1
      objectAbortRef.current?.abort()
      setObjectSelection((state) => (state.status === 'idle' ? state : { ...state, status: 'idle', message: undefined }))
      dispatchSelectionDraft({ type: 'invalidate' })
    }
  }, [selectionMode])


  // CUT-06：选区 ↔ 蒙版命令（面板 + 快捷键共用；预览不入栈，写文档的动作各 1 笔）。
  const readCoverageFromAsset = useCallback(async (assetId: string): Promise<SelectionRasterType | undefined> => {
    const document = getCurrentDocument()
    const asset = document.assets[assetId]
    if (!asset) return undefined
    const url = resolveDocumentAssetUrl(asset)
    if (!url) return undefined
    try {
      const response = await fetch(url)
      if (!response.ok) return undefined
      const pixels = await decodeSelectionPixels(await response.blob())
      return createCoverageFromPixels(pixels, { mode: 'luminance' })
    } catch {
      return undefined
    }
  }, [getCurrentDocument])

  const selectionCommands = useMemo<SelectionCommands>(() => {
    // 作用域解析只有一份（selection-scope.ts）：菜单门禁读同一个函数，不会与命令分叉。
    const scopeOf = (): ResolvedSelectionScope | undefined =>
      resolveSelectionScope(getCurrentDocument(), editTargetRef.current)
    const beginPreviewWithCoverage = (
      coverage: SelectionRasterType,
      scope: NonNullable<ReturnType<typeof scopeOf>>,
    ): boolean => {
      const target = scope.isMaskScope
        ? { documentId: scope.document.id, layerId: scope.layerId!, sourceAssetId: scope.maskAssetId!, sourceRevision: '' }
        : { documentId: scope.document.id, layerId: DOCUMENT_SCOPE_LAYER_ID, sourceAssetId: documentSelectionAssetId(scope.document.id), sourceRevision: '' }
      const empty = createSelectionRaster(scope.width, scope.height)
      if (selectionDraftRef.current.status !== 'idle') selectionDraftActions.invalidate()
      selectionDraftActions.begin(target)
      selectionDraftActions.base(empty)
      selectionDraftActions.previewMarquee({ coverage, base: empty })
      return true
    }
    const currentCoverage = async (scope: NonNullable<ReturnType<typeof scopeOf>>): Promise<SelectionRasterType> => {
      const draft = selectionDraftRef.current
      if (draft.status === 'preview' && draft.coverage
        && draft.coverage.width === scope.width && draft.coverage.height === scope.height) {
        return draft.coverage
      }
      const slot = scope.isMaskScope
        ? (scope.layerId ? maskSelections[scope.layerId] : undefined)
        : contentSelection
      const definition = slot?.definition
      if (!definition || definition.kind !== 'raster') return emptyCoverage(scope.width, scope.height)
      const coverage = await readCoverageFromAsset(definition.assetId)
      if (!coverage || coverage.width !== scope.width || coverage.height !== scope.height) {
        return emptyCoverage(scope.width, scope.height)
      }
      return coverage
    }
    const targetLayerIdForMask = (): string | undefined => {
      const document = getCurrentDocument()
      const target = editTargetRef.current
      if (target?.layerId) return target.layerId
      if (selection.length === 1) return selection[0]
      return document.rootLayerIds.find((id) => document.layers[id]?.type === 'image')
    }
    return {
      async selectAll() {
        const scope = scopeOf()
        if (!scope) return false
        return beginPreviewWithCoverage(selectAllCoverage(scope.width, scope.height), scope)
      },
      async invertSelection() {
        const scope = scopeOf()
        if (!scope) return false
        const base = await currentCoverage(scope)
        return beginPreviewWithCoverage(invertCoverage(base), scope)
      },
      deselect() {
        dispatchSelectionDraft({ type: 'invalidate' })
        setPixelSelection(undefined)
        return true
      },
      async fillSelection(fill: SelectionFill) {
        const scope = scopeOf()
        if (!scope) return false
        const base = await currentCoverage(scope)
        const current = getCurrentDocument()
        const label = translateOptional(editorI18nRef.current, fill === 'white' ? 'editor.selection.history.fillWhite' : 'editor.selection.history.fillBlack', fill === 'white' ? 'Fill selection with white' : 'Fill selection with black')
        if (scope.isMaskScope && scope.layerId && scope.maskAssetId) {
          const existing = await readCoverageFromAsset(scope.maskAssetId)
          const filled = fillMaskCoverage({ existing, selection: base, fill })
          if (filled.error) return false
          const payload = createSelectionToMaskPayload({
            document: current,
            layerId: scope.layerId,
            selection: filled.coverage,
            existingMaskCoverage: existing,
            mode: 'replace',
            encode: coverageToPngDataUrl,
          })
          if (payload.error) return false
          await applyPatches([payload.assetPatch, ...payload.maskPatches], label)
          return true
        }
        const coverage = fillSelectionAssetCoverage({ selection: base, fill })
        const assetId = documentSelectionAssetId(current.id)
        const asset = {
          id: assetId,
          kind: 'image' as const,
          mimeType: 'image/png',
          source: { kind: 'data' as const, data: coverageToPngDataUrl(coverage) },
          width: coverage.width,
          height: coverage.height,
        }
        const patch = current.assets[assetId]
          ? { op: 'replace' as const, path: ['assets', assetId] as const, value: asset }
          : { op: 'add' as const, path: ['assets', assetId] as const, value: asset }
        await applyPatches([patch], label)
        setPixelSelection({ definition: { kind: 'raster', assetId, width: coverage.width, height: coverage.height } })
        return true
      },
      async selectionToMask(mode: SelectionToMaskMode) {
        const current = getCurrentDocument()
        const layerId = targetLayerIdForMask()
        if (!layerId) return false
        const layer = current.layers[layerId]
        if (!layer || layer.type !== 'image') return false
        const scope = scopeOf()
        if (!scope) return false
        const selectionCoverage = await currentCoverage(scope)
        const maskAssetId = layer.mask?.assetId
        const existing = maskAssetId ? await readCoverageFromAsset(maskAssetId) : undefined
        const payload = createSelectionToMaskPayload({
          document: current,
          layerId,
          selection: selectionCoverage,
          existingMaskCoverage: existing,
          mode,
          encode: coverageToPngDataUrl,
        })
        if (payload.error || payload.maskPatches.length === 0) return false
        const label = translateOptional(editorI18nRef.current, 'editor.selection.history.toMask', 'Selection to mask')
        await applyPatches([payload.assetPatch, ...payload.maskPatches], label)
        return true
      },
      async selectionToMaskOutput(output: SelectionToMaskOutput, options: SelectionToMaskOutputOptions = {}) {
        const current = getCurrentDocument()
        const layerId = targetLayerIdForMask()
        if (!layerId) return false
        const layer = current.layers[layerId]
        if (!layer || layer.type !== 'image') return false
        if (output === 'selection') return this.maskToSelection()
        const scope = scopeOf()
        if (!scope) return false
        const selectionCoverage = await currentCoverage(scope)
        const maskAssetId = layer.mask?.assetId
        const existing = maskAssetId ? await readCoverageFromAsset(maskAssetId) : undefined
        const payload = await createSelectionToMaskOutputPayloadAsync({
          document: current,
          layerId,
          selection: selectionCoverage,
          existingMaskCoverage: existing,
          mode: options.mode ?? (layer.mask ? 'replace' : 'new'),
          output,
          encode: coverageToPngDataUrl,
          bakeMask: options.bakeMask,
          keepOriginalMask: options.keepOriginalMask,
        })
        if (payload.error || payload.pending) return false
        if (payload.output === 'new-document') {
          if (!payload.newDocument || !onRequestNewDocumentRef.current) return false
          onRequestNewDocumentRef.current(payload.newDocument)
          return true
        }
        if (payload.patches.length === 0) return false
        const label = translateOptional(editorI18nRef.current, 'editor.selection.history.toMask', 'Selection to mask')
        await applyPatches([...payload.patches], label)
        return true
      },
      async maskToSelection() {
        const current = getCurrentDocument()
        const layerId = targetLayerIdForMask()
        if (!layerId) return false
        const layer = current.layers[layerId]
        if (!layer || layer.type !== 'image' || !layer.mask?.assetId) return false
        const maskCoverage = await readCoverageFromAsset(layer.mask.assetId)
        if (!maskCoverage) return false
        const target = editTargetRef.current
        if (target?.kind === 'mask') {
          return beginPreviewWithCoverage(maskCoverage, { document: current, isMaskScope: true, layerId, maskAssetId: layer.mask.assetId, width: maskCoverage.width, height: maskCoverage.height })
        }
        try {
          const documentCoverage = resampleLayerCoverageToDocumentSpace({
            document: current,
            layerId,
            assetId: layer.mask.assetId,
            coverage: maskCoverage,
          })
          if (!documentCoverage) return false
          return beginPreviewWithCoverage(documentCoverage, { document: current, isMaskScope: false, layerId: undefined, maskAssetId: undefined, width: current.canvas.width, height: current.canvas.height })
        } catch {
          return false
        }
      },
    }
  }, [applyPatches, contentSelection, editTarget, getCurrentDocument, maskSelections, readCoverageFromAsset, selection, selectionDraftActions, setPixelSelection])

  /*
   * 选区快捷键（Cmd+A / Cmd+Shift+I / Cmd+D）不在这里另开一张表：
   * 它们已经是 select.all / select.invert / select.deselect 三个动作的 shortcut，
   * 由上面的分发器统一执行。
   */



  const value = useMemo<EditorContextValue>(
    () => ({
      document: runtimeDocument,
      getCurrentDocument,
      engine,
      engineFactory,
      resizeMode,
      processor: scopedProcessor ?? null,
      commandManager: commandManagerRef.current,
      history,
      interactionSession,
      selection,
      setSelection,
      pixelSelection,
      setPixelSelection,
      selectionDraft,
      selectionDraftActions,
      editTarget,
      setEditTarget: setExplicitEditTarget,
      marqueeShape,
      setMarqueeShape,
      selectionMode,
      setSelectionMode,
      objectSelectionProviders,
      objectSelection,
      objectSelectionActions,
      wandOptions,
      setWandOptions,
      backgroundPreview,
      backgroundPreviewOptions,
      setBackgroundPreview,
      cropFrame,
      setCropFrame,
      cropAspectRatio,
      setCropAspectRatio,
      cropNoticeKey,
      applyCrop,
      cancelCrop,
      trimEditing,
      setTrimEditing,
      trimNoticeKey,
      applyTrim,
      clearTrim,
      convertTrim,
      selectionCommands,
      selectionNoticeKey,
      setSelectionNoticeKey,
      confirmedSelection,
      selectionRefineSession,
      beginSelectionRefine,
      closeSelectionRefine,
      applySelectionCoverage,
      translateSelection,
      warpSession: warpState,
      warpControlId,
      setWarpControlId,
      dispatchWarp,
      beginWarp,
      cancelWarp,
      applyWarp,
      proposeWarpCandidate,
      setWarpCandidateProvider,
      warpCandidateBusy,
      textureSession: textureState,
      texturePreviewImage,
      warpSourceImage,
      textureMaskOptions,
      texturePickerOpen,
      openTexturePicker,
      closeTexturePicker, applyTexturePickerSelection,
      dispatchTexture,
      beginTexture,
      cancelTexture,
      applyTexture,
      activeToolId,
      setActiveTool: setActiveToolId,
      drawingStyle,
      setDrawingStyle,
      maskBrushSettings,
      setMaskBrushSettings,
      applyPatches,
      applyProcessorResult,
      channelPreview,
      setChannelPreview,
      clearChannelPreview,
      beginInteraction,
      appendInteractionPatches,
      commitInteraction,
      cancelInteraction,
      hasOpenInteraction,
      undo,
      redo,
      jumpToHistory,
    }),
    [runtimeDocument, getCurrentDocument, engine, engineFactory, resizeMode, scopedProcessor, history, interactionSession, selection, setSelection, pixelSelection, selectionDraft, selectionDraftActions, marqueeShape, selectionMode, objectSelectionProviders, objectSelection, objectSelectionActions, wandOptions, backgroundPreview, backgroundPreviewOptions, cropFrame, cropAspectRatio, cropNoticeKey, applyCrop, cancelCrop, trimEditing, trimNoticeKey, applyTrim, clearTrim, convertTrim, selectionCommands, editTarget, selectionNoticeKey, confirmedSelection, selectionRefineSession, beginSelectionRefine, closeSelectionRefine, applySelectionCoverage, translateSelection, warpState, warpControlId, dispatchWarp, beginWarp, cancelWarp, applyWarp, proposeWarpCandidate, setWarpCandidateProvider, warpCandidateBusy, textureState, texturePreviewImage, warpSourceImage, textureMaskOptions, texturePickerOpen, openTexturePicker, closeTexturePicker, dispatchTexture, beginTexture, cancelTexture, applyTexture, activeToolId, drawingStyle, setDrawingStyle, maskBrushSettings, setMaskBrushSettings, applyPatches,
      applyProcessorResult, channelPreview, setChannelPreview, clearChannelPreview,
      beginInteraction, appendInteractionPatches, commitInteraction, cancelInteraction, hasOpenInteraction,
      undo, redo, jumpToHistory],
  )

  /*
   * 分发器在事件里读 ref：把它放依赖里会让每次状态变化都重装监听，且闭包仍可能落后一帧。
   * 用 layout effect（而不是 passive）是为了在本帧绘制前就把值换掉：否则 commit 与 effect
   * 之间落进来的按键会读到上一帧的 context（旧的 history.canUndo / selection / cropFrame），
   * 门禁和 run() 都按过期状态判定。
   */
  useLayoutEffect(() => {
    contextRef.current = value
  }, [value])

  return (
    <EditorContext.Provider value={value}>
      {children}
      <ResizeModeToast notice={resizeModeNotice} onDismiss={dismissResizeModeNotice} />
    </EditorContext.Provider>
  )
}

async function flushInteractionPatches(
  queue: InteractionPatchQueue,
  manager: CommandManager | null,
): Promise<void> {
  const patches = queue.pending
  queue.pending = null
  if (patches === null || patches.length === 0) {
    await queue.processing
    return
  }
  queue.processing = queue.processing.then(() => manager?.appendPatches(patches) ?? Promise.resolve())
  await queue.processing
}

function isProcessorResultTargetCurrent(document: EditorDocument, layerId: string, target: ProcessorResultTarget): boolean {
  const layer = document.id === target.documentId ? document.layers[layerId] : undefined
  return layer?.type === 'image'
    && !layer.locked
    && layer.assetId === target.sourceAsset.id
    && document.assets[target.sourceAsset.id] === target.sourceAsset
    && (!target.maskAsset || (layer.mask?.assetId === target.maskAsset.id && document.assets[target.maskAsset.id] === target.maskAsset))
    && (!target.maskState || layer.mask === target.maskState)
    && (!target.expectMaskAbsent || !layer.mask)
}

function assertProcessorResultTarget(document: EditorDocument, layerId: string, target: ProcessorResultTarget): void {
  if (!isProcessorResultTargetCurrent(document, layerId, target)) {
    throw new Error('Processor result target changed; result was discarded')
  }
}

// The scheduler is deliberately kept outside React state. Interaction frames
// must not cause a provider render merely because a pointer moved.
function scheduleFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  return globalThis.setTimeout(callback, 16) as unknown as number
}

function cancelScheduledFrame(frame: number): void {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
  else globalThis.clearTimeout(frame)
}



/**
 * 历史标签的 i18n 取值：Provider 之外（旧测试/宿主未包 I18nProvider）退回英文常量，
 * 保证 `EditorProvider` 单独渲染时行为不变。
 */
function translateOptional(i18n: I18n | undefined, key: string, fallback: string): string {
  if (!i18n) return fallback
  try { return i18n.t(key) } catch { return fallback }
}

/** CUT-06：选区 ↔ 蒙版命令（面板与全局快捷键共用）。 */
export interface SelectionCommands {
  selectAll(): Promise<boolean>
  invertSelection(): Promise<boolean>
  deselect(): boolean
  fillSelection(fill: SelectionFill): Promise<boolean>
  selectionToMask(mode: SelectionToMaskMode): Promise<boolean>
  /** SELECT-MASK-OUTPUT-01：按输出策略（current-layer/new-layer-mask/new-layer-alpha/new-document/selection）落盘。 */
  selectionToMaskOutput(output: SelectionToMaskOutput, options?: SelectionToMaskOutputOptions): Promise<boolean>
  maskToSelection(): Promise<boolean>
}
