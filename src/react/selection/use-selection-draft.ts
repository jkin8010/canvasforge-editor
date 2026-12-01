import { useCallback, useEffect, useRef } from 'react'
import { resolveDocumentAssetUrl } from '../../core/assets/local-assets.js'


import { useEditor } from '../editor/editor-context.js'
import type { SelectionDefinition, SelectionRaster } from '../../core/selection/index.js'
import type { DocumentAsset, EditorDocument, EditorLayer, LayerMask } from '../../core/index.js'
import {
  combineSelectionCoverage,
  refineSelectionCoverage,
  coverageToProcessorSource,
  selectionResultToCoverage,
  type SelectionComputeDeps,
} from './selection-draft-compute.js'
import { createCoverageFromPixels, decodeSelectionPixels } from './selection-coverage-source.js'
import {
  canReuseConfirmedSelectionBase,
  canReuseMarqueeDraft,
  createEmptySelectionBase,
  createMarqueePixelSpace,
  DOCUMENT_SCOPE_LAYER_ID,
  findTopmostImageLayerId,
  isMarqueeLayerSupported,
  marqueeCoverageForDocumentRect,
  type DocumentRect,
  type MarqueeDraftTarget,
  type MarqueeShape,
} from './selection-marquee.js'
import { documentPointToSelectionPixel } from '../../core/selection/selection-coordinates.js'
import {
  createDocumentSelectionSpace,
  createEmptyDocumentSelectionBase,
  documentSelectionAssetId,
  documentSelectionCoverageForRect,
  resampleLayerCoverageToDocumentSpace,
} from './selection-document-space.js'
import {
  rasterizeLassoInAssetSpace,
  rasterizeLassoInDocumentSpace,
  snapLassoPointsToPixelGrid,
  type LassoPoint,
} from './selection-lasso.js'
import {
  buildMagneticEdgeMap,
  snapMagneticPoint,
  type MagneticEdgeMap,
} from './selection-magnetic.js'
import {
  composeDocumentImage,
  prepareWandCompositionAssets,
  runMagicWand,
  type RgbaImage,
  type WandOptions,
} from './selection-wand.js'

/**
 * Selection Draft 的 React 接点（CUT-01C-2；SEL-WASM-01 改为异步 processor 计算）。
 *
 * `compute(mode)` 是**选区来源 Phase A**：
 * 当前选中图像图层的 **Mask/Channels 灰度**（有遮罩用遮罩资产，否则用图层源资产）
 * → 解码为源资产像素（DPR 不参与）→ 亮度/alpha → 覆盖度 → 交给 Draft（预览，不入栈）。
 *
 * 覆盖度的 combine/refine 由本 hook 的 effect 通过 **Rust/WASM processor**（`selection-combine`
 * / `selection-refine`）重算；冻结契约的纯 TS 实现只用于对拍/测试，不参与生产路径。
 *
 * 迟到结果纪律：
 * - `begin()` 产生单调 requestId 的目标快照；结果回来时 reducer 用冻结契约
 *   `checkSelectionResultFreshness` 判定，Cancel/换层/换文档/工具切换/卸载后的迟到结果整条丢弃；
 * - processor 侧用 `computeToken` 淘汰旧结果（快速拖动参数时只接受最新一轮）。
 */
export interface SelectionDraftController {
  /**
   * 选区来源 Phase A（CUT-01C 交付点，SEL-DOC-01 恢复）：
   * 按**当前编辑目标作用域**把 Mask/Channels 灰度（或 Alpha）程序化生成选区**预览**。
   * - mask 目标：来源 = 目标图层蒙版资产（无蒙版用图层资产），结果在蒙版像素空间；
   * - content 目标：来源 = 当前/最上层图像图层资产，结果重采样到**文档空间**。
   * 只产生 draft 预览（不入栈），仍可 Add/Subtract/Expand/Feather 后 Confirm 一笔。
   */
  computeFromSource(mode?: 'luminance' | 'alpha'): Promise<boolean>
  /**
   * 套索物化（CUT-03）：把**文档坐标**的闭合路径按当前作用域栅格化为覆盖度，
   * 走既有的 marquee 输入管线（base/operation/refine 与 Confirm 完全复用）。
   * 返回 false 表示不能物化（点太少 / 作用域不支持 / 换文档等）。
   */
  materializeLasso(points: readonly LassoPoint[]): boolean
  /**
   * SEL-MAGNETIC-01：按当前文档 revision 构建/复用磁吸边缘图（文档空间合成图）。
   * 失败或空图返回 undefined，调用方按原始点继续。
   */
  prepareMagneticEdgeMap(): Promise<MagneticEdgeMap | undefined>
  /** 磁吸吸附（同步、确定性）；边缘图未就绪时返回原始点。 */
  snapMagneticPoint(point: LassoPoint): LassoPoint
  /**
   * Magic Wand（CUT-04）：在 `point`（文档坐标）处以颜色相似规则生成选区**预览**。
   * 采样图像按当前编辑目标作用域：content ⇒ 文档空间（This Layer / All Layers 文档模型合成）；
   * mask ⇒ 蒙版资产像素空间（rotation/skew 契约拒绝）。大图按时间片分块执行。
   */
  runWandAt(
    point: { readonly x: number; readonly y: number },
    options: WandOptions,
    onProgress?: (progress: SelectionWandProgress) => void,
  ): Promise<boolean>
  /**
   * Marquee 拖拽（CUT-02）：开始一次交互（建立/复用 draft 目标，并解析"既有选区"作为 base）。
   * 之后再调用 `previewMarquee` 刷新形状；每次都是从 shapes 原始结果重算，不累计。
   */
  /**
   * 开始一次 Marquee 交互（CUT-02-FIX P2-1/P2-2）。
   * 返回 `false` 表示**不能开始**（图层不支持或没有单个图像图层），调用方不得进入拖拽，
   * 并按 `selectionNoticeKey` 给用户提示。
   */
  beginMarquee(): boolean
  /** 用当前拖拽矩形刷新预览（同步栅格化 + 异步 processor 合成/细化）。 */
  /** 返回本次输入是否真的产生了预览（极小/越界/缓冲帧为 false）。 */
  previewMarquee(rect: DocumentRect, shape: MarqueeShape): boolean
  /** 丢弃未确认 draft（切层/切文档等；已确认选区在文档里，不受影响）。 */
  invalidate(): void
  confirm(): Promise<void>
  cancel(): void
  setOperation(operation: Parameters<ReturnType<typeof useEditor>['selectionDraftActions']['setOperation']>[0]): void
  getSelectionOperation(): 'replace' | 'add' | 'subtract' | 'intersect'
  setRefinement(refinement: { expandPx?: number; featherPx?: number }): void
}

export interface SelectionWandProgress {
  readonly phase: 'compositing' | 'matching' | 'done'
  /** 已完成的分块次数（>1 证明时间片执行；大图可观测）。 */
  readonly chunks: number
}

/** 覆盖度对象的稳定身份（用于缓存"同一 base+incoming+operation"的合并结果）。 */
const rasterIds = new WeakMap<SelectionRaster, number>()
let nextRasterId = 1
function rasterId(raster: SelectionRaster): number {
  let id = rasterIds.get(raster)
  if (id === undefined) {
    id = nextRasterId
    nextRasterId += 1
    rasterIds.set(raster, id)
  }
  return id
}

export function useSelectionDraft(): SelectionDraftController {
  const { processor, document, getCurrentDocument, selection, selectionDraft, selectionDraftActions, pixelSelection, setSelection } = useEditor()
  const selectionDraftRef = useRef(selectionDraft)
  selectionDraftRef.current = selectionDraft
  // CUT-02-FIX4：指针回调可能在 React re-render 之前被调用（陈旧闭包），
  // 因此**判定用的输入**（当前已确认选区 / 选中图层 / 确认缓存）一律从 ref 读当前值，
  // 不能依赖 useCallback 创建时捕获的 state（否则清除选区后仍会把旧选区当 base）。
  const pixelSelectionRef = useRef(pixelSelection)
  pixelSelectionRef.current = pixelSelection
  const pendingRef = useRef<{ token: number; promise: Promise<void> } | null>(null)
  /** 拖动 expand/feather 时复用同一份 combine 结果：预览仍从 base 重算，只是省一次往返。 */
  const mergedRef = useRef<{ key: string; coverage: SelectionRaster } | null>(null)
  /** 覆盖度 → 已编码 PNG 载荷缓存：拖动参数时复用，避免每次重算都重新编码。 */
  const encodedRef = useRef(new WeakMap<SelectionRaster, Promise<import('../../processor/index.js').ProcessorSource>>())

  // 预热：Selection 工具打开时就把 processor（worker + WASM）初始化好，
  // 让用户的第一次参数拖动不必再付冷启动成本（首次真实操作仍幂等地 initialize）。
  useEffect(() => {
    if (!processor) return
    void processor.initialize().catch(() => {
      // 预热失败不阻塞 UI；真正计算时会再试并走 computeFailed 的降级路径。
    })
  }, [processor])

  // 预览计算：输入或参数变化 ⇒ 用 WASM processor 重算，结果按 token 回填 reducer。
  useEffect(() => {
    const state = selectionDraft
    if (!processor || state.status !== 'preview' || !state.pending || !state.baseCoverage) return
    const token = state.computeToken
    const base = state.baseCoverage
    const incoming = state.incomingCoverage
    const operation = state.operation
    const expandPx = state.refinement.expandPx
    const featherPx = state.refinement.featherPx
    let cancelled = false
    const deps: SelectionComputeDeps = {
      processor,
      encodeCoverage: coverageToProcessorSource,
      decodeCoverage: selectionResultToCoverage,
    }
    const run = (async () => {
      try {
        const encodeCached = (raster: SelectionRaster) => {
          const cache = encodedRef.current
          let encoded = cache.get(raster)
          if (!encoded) {
            encoded = deps.encodeCoverage(raster)
            cache.set(raster, encoded)
          }
          return encoded
        }
        const mergedKey = `${rasterId(base)}|${incoming ? rasterId(incoming) : 'none'}|${operation}`
        let merged = mergedRef.current?.key === mergedKey ? mergedRef.current.coverage : undefined
        if (incoming && !merged) {
          merged = await combineSelectionCoverage({ base, incoming, operation }, deps)
          mergedRef.current = { key: mergedKey, coverage: merged }
        }
        const refinedSource = merged ?? base
        const coverage = await refineSelectionCoverage(
          { source: refinedSource, expandPx, featherPx },
          deps,
          { sourcePayload: await encodeCached(refinedSource) },
        )
        if (!cancelled) selectionDraftActions.computed(token, coverage)
      } catch (error) {
        // 失败不提交、不产生历史；保留上一次可用预览（例如参数非法/processor 短暂不可用）。
        if (!cancelled) {
          console.warn('[selection] processor preview failed', error instanceof Error ? error.message : String(error))
          selectionDraftActions.computeFailed(token)
        }
      }
    })()
    pendingRef.current = { token, promise: run }
    return () => {
      cancelled = true
    }
  }, [processor, selectionDraft, selectionDraftActions])

  const { setSelectionNoticeKey, confirmedSelection, editTarget } = useEditor()
  const editTargetRef = useRef(editTarget)
  editTargetRef.current = editTarget
  const confirmedSelectionRef = useRef(confirmedSelection)
  confirmedSelectionRef.current = confirmedSelection
  /** 无已确认选区时的空 base 尺寸（延迟到首次有效 marquee 才 dispatch）。 */
  const pendingEmptyBaseRef = useRef<{ width: number; height: number } | null>(null)
  /** 磁吸边缘图缓存：按 document revision/画布尺寸失效。 */
  const magneticCacheRef = useRef<{ key: string; map?: MagneticEdgeMap; promise?: Promise<MagneticEdgeMap | undefined> } | null>(null)
  /**
   * 本轮 draft 目标（**同步**记录）：`begin` 之后 React 尚未 re-render 时，最早的几次
   * pointermove 仍会读到旧的 idle 状态。用同步 ref 判断"是否已 begin"，避免丢掉最初几帧输入
   * （WebKit 上拖拽事件快、re-render 慢，实测会把整段输入丢掉，只剩 base 预览）。
   */
  const marqueeTargetRef = useRef<MarqueeDraftTarget | null>(null)
  /** 当前选区的同步镜像：pointermove 回调可能在切层后的同一批事件里拿到旧闭包。 */
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  /**
   * 目标切换窗口期的拖拽帧缓冲（CUT-02-FIX3）：`begin(B)` 已 dispatch 但 reducer 仍是 A 的
   * preview 时，输入既不能送进 A（错目标），也不能丢（会没有预览）。这里 latest-wins 暂存，
   * 目标生效后**只 flush 一次**（flush 后立刻清空，避免 dispatch 循环）。
   */
  const pendingFrameRef = useRef<{ rect: DocumentRect; shape: MarqueeShape; target: MarqueeDraftTarget } | null>(null)

  /** 选区来源 Phase A：按作用域从 Mask/Channels 灰度（或 Alpha）生成 draft 预览。 */
  const computeFromSource = useCallback(async (mode: 'luminance' | 'alpha' = 'luminance'): Promise<boolean> => {
    const current = getCurrentDocument()
    const target = editTargetRef.current
    const isMaskScope = target?.kind === 'mask'
    // 来源图层：mask 目标用目标图层；content 目标用当前选中图层，未选中时取最上层图像图层。
    const layerId = target?.layerId ?? selectionRef.current[0] ?? findTopmostImageLayerId(current)
    if (!layerId) {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.needLayer')
      return false
    }
    const layer = current.layers[layerId]
    if (!layer || layer.type !== 'image') {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.needLayer')
      return false
    }
    // mask 目标：来源 = 蒙版资产（无蒙版时回退图层资产）；content：图层资产。
    const assetId = isMaskScope ? (layer.mask?.assetId ?? layer.assetId) : layer.assetId
    const asset = current.assets[assetId]
    if (!asset) return false
    if (isMaskScope && !isMarqueeLayerSupported(current, layerId, assetId)) {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.unsupported')
      return false
    }
    setSelectionNoticeKey(null)
    const bytes = await resolveAssetBytes(asset)
    if (!bytes) return false
    const pixels = await decodeSelectionPixels(bytes)
    const sourceCoverage = createCoverageFromPixels(pixels, { mode })
    // 结果覆盖度：mask 作用域保持蒙版像素空间；content 作用域重采样到文档空间（1:1 文档像素）。
    const coverage = isMaskScope
      ? sourceCoverage
      : resampleLayerCoverageToDocumentSpace({ document: current, layerId, assetId, coverage: sourceCoverage })
    if (!coverage) return false
    // 建立 draft 目标（与 marquee 相同的 scope 目标），再把来源覆盖度作为首个输入 ⇒ 预览。
    if (selectionDraftRef.current.status !== 'idle') selectionDraftActions.invalidate()
    const scopeTarget = isMaskScope
      ? {
          scope: 'mask' as const,
          documentId: current.id,
          layerId,
          sourceAssetId: assetId,
        }
      : {
          scope: 'document' as const,
          documentId: current.id,
          layerId: DOCUMENT_SCOPE_LAYER_ID,
          sourceAssetId: documentSelectionAssetId(current.id),
        }
    marqueeTargetRef.current = scopeTarget
    const snapshot = selectionDraftActions.begin({
      documentId: current.id,
      layerId: scopeTarget.layerId,
      sourceAssetId: scopeTarget.sourceAssetId,
      sourceRevision: '',
    })
    selectionDraftActions.incoming({
      target: snapshot,
      coverage,
      definition: { kind: 'raster', assetId, width: coverage.width, height: coverage.height },
    })
    return true
  }, [getCurrentDocument, selectionDraftActions, setSelectionNoticeKey])

  const gestureRef = useRef(0)
  const beginMarquee = useCallback((): boolean => {
    gestureRef.current += 1
    const current = getCurrentDocument()
    const state = selectionDraftRef.current
    const previous = marqueeTargetRef.current
    const target = editTargetRef.current
    // SEL-DOC-01 rev3：作用域跟随**编辑目标** —— 蒙版缩略图 ⇒ 蒙版像素空间；
    // 元素缩略图（默认）或无图层 ⇒ 文档级（整画布）。
    if (target?.kind === 'mask') {
      const layer = current.layers[target.layerId]
      if (!layer || layer.type !== 'image' || !layer.mask?.assetId) {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.maskMissing')
        marqueeTargetRef.current = null
        return false
      }
      const maskAssetId = layer.mask.assetId
      const maskAsset = current.assets[maskAssetId]
      if (!maskAsset) {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.maskMissing')
        marqueeTargetRef.current = null
        return false
      }
      // 蒙版作用域沿用图层像素空间路径（冻结契约拒绝 rotation/skew）。
      if (!isMarqueeLayerSupported(current, target.layerId, maskAssetId)) {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.unsupported')
        marqueeTargetRef.current = null
        return false
      }
      setSelectionNoticeKey(null)
      const next: MarqueeDraftTarget = {
        scope: 'mask',
        documentId: current.id,
        layerId: target.layerId,
        sourceAssetId: maskAssetId,
      }
      const draftTarget = state.target
        ? {
            scope: 'mask' as const,
            documentId: state.target.documentId,
            layerId: state.target.layerId,
            sourceAssetId: state.target.sourceAssetId,
          }
        : null
      const reusable = canReuseMarqueeDraft({ previous, draftStatus: state.status, draftTarget, next })
      marqueeTargetRef.current = next
      if (reusable) return true
      if (state.status !== 'idle') selectionDraftActions.invalidate()
      const maskSpace = {
        width: maskAsset.width ?? layer.size.width,
        height: maskAsset.height ?? layer.size.height,
      }
      const beginTarget = {
        documentId: current.id,
        layerId: target.layerId,
        sourceAssetId: maskAssetId,
        sourceRevision: layer.mask.revision?.sourceRevision ?? '',
      }
      // base：当前作用域（蒙版级）的已确认选区。
      const confirmed = pixelSelectionRef.current
      const definition = confirmed?.definition
      const cached = confirmedSelectionRef.current
      const reusableBase = canReuseConfirmedSelectionBase({
        cached,
        pixelSelection: confirmed,
        layerId: target.layerId,
        scope: 'mask',
        assetExists: (assetId) => Boolean(current.assets[assetId]),
      })
      if (reusableBase && cached) {
        selectionDraftActions.begin(beginTarget, cached.coverage)
        return true
      }
      selectionDraftActions.begin(beginTarget)
      if (definition?.kind !== 'raster' || definition.assetId !== maskAssetId) {
        selectionDraftActions.base(createEmptySelectionBase(maskSpace.width, maskSpace.height))
        return true
      }
      void (async () => {
        try {
          const bytes = await resolveAssetBytes(maskAsset)
          if (!bytes) { selectionDraftActions.base(createEmptySelectionBase(maskSpace.width, maskSpace.height)); return }
          const pixels = await decodeSelectionPixels(bytes)
          selectionDraftActions.base(createCoverageFromPixels(pixels, { mode: 'luminance' }))
        } catch {
          selectionDraftActions.base(createEmptySelectionBase(maskSpace.width, maskSpace.height))
        }
      })()
      return true
    }

    // content（默认）：文档级选区，1:1 文档像素。
    const space = createDocumentSelectionSpace(current)
    const documentAssetId = documentSelectionAssetId(current.id)
    const next: MarqueeDraftTarget = {
      scope: 'document',
      documentId: current.id,
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      sourceAssetId: documentAssetId,
    }
    const draftTarget = state.target
      ? {
          scope: 'document' as const,
          documentId: state.target.documentId,
          layerId: state.target.layerId,
          sourceAssetId: state.target.sourceAssetId,
        }
      : null
    const reusable = canReuseMarqueeDraft({ previous, draftStatus: state.status, draftTarget, next })
    marqueeTargetRef.current = next
    if (reusable) return true
    // 目标不同（或没有可复用的预览）：丢弃**未确认** draft；已确认选区在各自作用域槽位里保留。
    if (state.status !== 'idle') selectionDraftActions.invalidate()
    selectionDraftActions.begin({
      documentId: current.id,
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      sourceAssetId: documentAssetId,
      sourceRevision: '',
    })
    // base = 当前**有效**的已确认文档级选区（pixelSelection 指向的栅格资产仍在文档里且尺寸=文档尺寸）。
    const confirmed = pixelSelectionRef.current
    const definition = confirmed?.definition
    const confirmedAssetId = definition?.kind === 'raster' ? definition.assetId : undefined
    const confirmedAsset = confirmedAssetId ? current.assets[confirmedAssetId] : undefined
    const matchesDocumentSize = Boolean(confirmedAsset)
      && confirmedAsset?.width === space.width
      && confirmedAsset?.height === space.height
    const cached = confirmedSelectionRef.current
    const reusableBase = canReuseConfirmedSelectionBase({
      cached,
      pixelSelection: confirmed,
      layerId: DOCUMENT_SCOPE_LAYER_ID,
      scope: 'document',
      assetExists: (assetId) => Boolean(current.assets[assetId]),
    })
    if (reusableBase && cached) {
      // 快速路径：确认时缓存了同一份文档级覆盖度 ⇒ 同步提供 base（无异步空窗）。
      selectionDraftActions.begin({
        documentId: current.id,
        layerId: DOCUMENT_SCOPE_LAYER_ID,
        sourceAssetId: documentAssetId,
        sourceRevision: '',
      }, cached.coverage)
      return true
    }
    if (!confirmedAssetId || !matchesDocumentSize) {
      // 没有已确认的文档级选区 ⇒ base 就是文档尺寸的空栅格，立即提供（否则 reducer 永远等不到 base）。
      selectionDraftActions.base(createEmptyDocumentSelectionBase(space))
      return true
    }
    void (async () => {
      try {
        const bytes = await resolveAssetBytes(confirmedAsset!)
        if (!bytes) { selectionDraftActions.base(createEmptyDocumentSelectionBase(space)); return }
        const pixels = await decodeSelectionPixels(bytes)
        selectionDraftActions.base(createCoverageFromPixels(pixels, { mode: 'luminance' }))
      } catch {
        selectionDraftActions.base(createEmptyDocumentSelectionBase(space))
      }
    })()
    return true
  }, [getCurrentDocument, selectionDraftActions, setSelectionNoticeKey])

  /** 套索物化：按编辑目标作用域栅格化后送入既有 draft 管线（不另起历史/确认逻辑）。 */
  const materializeLasso = useCallback((points: readonly LassoPoint[]): boolean => {
    if (points.length < 3) return false
    // 文档坐标吸附到文档像素网格：选区输出是 1:1 像素栅格，吸附避免同一路径在不同 zoom 下
    // 因指针量化产生 >1px 的 bbox 抖动（路径顶点最多移动 0.5 文档像素）。
    const snapped = snapLassoPointsToPixelGrid(points)
    const current = getCurrentDocument()
    const target = editTargetRef.current
    const isMaskScope = target?.kind === 'mask'
    if (isMaskScope) {
      const layer = current.layers[target.layerId]
      if (!layer || layer.type !== 'image' || !layer.mask?.assetId) return false
      if (!isMarqueeLayerSupported(current, target.layerId, layer.mask.assetId)) {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.unsupported')
        return false
      }
    }
    // 复用 marquee 的作用域目标/base 建立（含已确认选区与缓存快速路径）。
    if (!beginMarquee()) return false
    const coverage = isMaskScope
      ? rasterizeLassoInAssetSpace({
          document: current,
          layerId: target.layerId,
          assetId: current.layers[target.layerId]!.mask!.assetId!,
          points: snapped,
        })
      : rasterizeLassoInDocumentSpace(current, snapped)
    if (!coverage) return false
    const base = isMaskScope
      ? (() => {
          const maskAsset = current.assets[current.layers[target.layerId]!.mask!.assetId!]
          return createEmptySelectionBase(maskAsset?.width ?? coverage.width, maskAsset?.height ?? coverage.height)
        })()
      : createEmptyDocumentSelectionBase(createDocumentSelectionSpace(current))
    // 与 marquee 拖拽完全同一条输入路径（base 未就绪时会 latest-wins 缓存后再算）。
    selectionDraftActions.previewMarquee({ coverage, base })
    return true
  }, [beginMarquee, getCurrentDocument, selectionDraftActions, setSelectionNoticeKey])

  /** Magic Wand：按作用域采样/合成 → 时间片匹配 → 走既有 previewMarquee 管线。 */
  const runWandAt = useCallback(async (
    point: { readonly x: number; readonly y: number },
    options: WandOptions,
    onProgress?: (progress: SelectionWandProgress) => void,
  ): Promise<boolean> => {
    const current = getCurrentDocument()
    const target = editTargetRef.current
    const isMaskScope = target?.kind === 'mask'
    const layerId = target?.layerId ?? selectionRef.current[0] ?? findTopmostImageLayerId(current)
    if (!layerId) {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.needLayer')
      return false
    }
    const layer = current.layers[layerId]
    if (!layer || layer.type !== 'image') {
      setSelectionNoticeKey('tool.canvasforge.builtin.selection.needLayer')
      return false
    }
    setSelectionNoticeKey(null)
    const sliceYield = (): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    const loadImage = async (assetId: string): Promise<RgbaImage | undefined> => {
      const asset = current.assets[assetId]
      if (!asset) return undefined
      const bytes = await resolveAssetBytes(asset)
      if (!bytes) return undefined
      const pixels = await decodeSelectionPixels(bytes)
      return { width: pixels.width, height: pixels.height, data: pixels.data }
    }
    let image: RgbaImage | undefined
    let seed: { readonly x: number; readonly y: number }
    if (isMaskScope) {
      // mask 作用域：蒙版资产像素空间（无蒙版时回退图层资产），rotation/skew 由契约拒绝。
      const maskAssetId = layer.mask?.assetId ?? layer.assetId
      let created: ReturnType<typeof createMarqueePixelSpace>
      try {
        created = createMarqueePixelSpace(current, layerId, maskAssetId)
      } catch {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.unsupported')
        return false
      }
      if (!created) {
        setSelectionNoticeKey('tool.canvasforge.builtin.selection.maskMissing')
        return false
      }
      image = await loadImage(maskAssetId)
      if (!image) return false
      seed = documentPointToSelectionPixel(created.space, point)
    } else {
      // content 作用域：文档空间 1:1。All Layers ⇒ 递归合成全部可见内容（图像层、组、
      // shape/text；文档模型合成，天然排除覆盖层/选区轮廓/Mask UI）；This Layer ⇒ 只取
      // 目标层（显式目标，忽略隐藏状态，但保留祖先组变换/蒙版）。
      const { images, maskImages, layerImages } = await prepareWandCompositionAssets(
        current,
        { loadAsset: (assetId) => loadImage(assetId), loadDataUrl: (dataUrl) => loadImageFromDataUrl(dataUrl) },
        options.source === 'this-layer' ? [layerId] : undefined,
      )
      onProgress?.({ phase: 'compositing', chunks: 0 })
      const composed = await composeDocumentImage({
        document: current,
        images,
        maskImages,
        layerImages,
        layerIds: options.source === 'this-layer' ? [layerId] : undefined,
        yieldControl: sliceYield,
      })
      image = composed.image
      seed = { x: Math.floor(point.x), y: Math.floor(point.y) }
      onProgress?.({ phase: 'matching', chunks: composed.chunks })
    }
    if (!image) return false
    const result = await runMagicWand({ image, seed, options, yieldControl: sliceYield })
    onProgress?.({ phase: 'done', chunks: result.chunks })
    // 走既有管线：与 marquee/lasso 完全同一套 base/operation/refine 与 Confirm。
    if (!beginMarquee()) return false
    const base = isMaskScope
      ? createEmptySelectionBase(result.coverage.width, result.coverage.height)
      : createEmptyDocumentSelectionBase(createDocumentSelectionSpace(current))
    selectionDraftActions.previewMarquee({ coverage: result.coverage, base })
    return true
  }, [beginMarquee, getCurrentDocument, selectionDraftActions, setSelectionNoticeKey])

  const prepareMagneticEdgeMap = useCallback(async (): Promise<MagneticEdgeMap | undefined> => {
    const current = getCurrentDocument()
    const key = `${current.id}|${current.metadata.revision ?? current.metadata.updatedAt}|${current.canvas.width}x${current.canvas.height}`
    const cached = magneticCacheRef.current
    if (cached?.key === key) return cached.map ?? cached.promise
    const promise = (async (): Promise<MagneticEdgeMap | undefined> => {
      try {
        const { images, maskImages, layerImages } = await prepareWandCompositionAssets(
          current,
          { loadAsset: (assetId) => loadDocumentImage(current, assetId), loadDataUrl: (dataUrl) => loadImageFromDataUrl(dataUrl) },
        )
        const { image } = await composeDocumentImage({ document: current, images, maskImages, layerImages })
        return buildMagneticEdgeMap(image)
      } catch {
        return undefined
      }
    })()
    magneticCacheRef.current = { key, promise }
    const map = await promise
    if (magneticCacheRef.current?.key === key) magneticCacheRef.current = { key, map, promise }
    return map
  }, [getCurrentDocument])

  const snapMagneticPointForDraft = useCallback((point: LassoPoint): LassoPoint => {
    const map = magneticCacheRef.current?.map
    return map ? snapMagneticPoint(map, point) : point
  }, [])

  const previewMarquee = useCallback((rect: DocumentRect, shape: MarqueeShape): boolean => {
    const current = getCurrentDocument()
    const target = marqueeTargetRef.current
    if (!target || target.documentId !== current.id) return false
    const state = selectionDraftRef.current
    const dispatchFor = (coverage: NonNullable<ReturnType<typeof marqueeCoverageForDocumentRect>>['coverage'], base: ReturnType<typeof createEmptySelectionBase>): boolean => {
      if (state.status !== 'preview') {
        // `begin` 已 dispatch 但 reducer 尚未生效：暂存最新帧（latest-wins），目标生效后 flush 一次。
        pendingFrameRef.current = { rect, shape, target }
        return false
      }
      if (!state.baseReady) {
        // base 未就绪（已确认选区仍在解码）：暂存最新帧，同时给空 base 让 reducer 先就绪。
        pendingFrameRef.current = { rect, shape, target }
      }
      // Add/Subtract 必须以上一次会话选区的 base 合并；空 base 会把并集算成新框。
      selectionDraftActions.previewMarquee({ coverage, base: state.baseCoverage ?? base })
      return true
    }
    if (target.scope === 'mask') {
      // 蒙版作用域：像素空间 = 该图层蒙版资产像素（沿用契约映射，含 rotation/skew 拒绝）。
      const result = marqueeCoverageForDocumentRect(current, target.layerId, shape, rect, target.sourceAssetId)
      if (!result) return false
      const maskAsset = current.assets[target.sourceAssetId]
      const base = createEmptySelectionBase(
        maskAsset?.width ?? result.coverage.width,
        maskAsset?.height ?? result.coverage.height,
      )
      return dispatchFor(result.coverage, base)
    }
    const result = documentSelectionCoverageForRect(current, shape, rect)
    // 极小拖拽 / 完全越界：不产生预览输入（按钮保持不可确认），也不动历史。
    if (!result) return false
    return dispatchFor(result.coverage, createEmptyDocumentSelectionBase(createDocumentSelectionSpace(current)))
  }, [getCurrentDocument, selectionDraftActions])

  // 缓冲帧 flush（单次）：reducer 已进入对应作用域的 preview 后，把最新缓冲帧投进去。
  useEffect(() => {
    const buffered = pendingFrameRef.current
    if (!buffered) return
    const target = marqueeTargetRef.current
    if (!target || target.documentId !== buffered.target.documentId || target.scope !== buffered.target.scope) return
    const draft = selectionDraft
    if (draft.status !== 'preview') return
    if (buffered.target.scope === 'document') {
      if (draft.target?.layerId !== DOCUMENT_SCOPE_LAYER_ID) return
      pendingFrameRef.current = null
      const current = getCurrentDocument()
      const result = documentSelectionCoverageForRect(current, buffered.shape, buffered.rect)
      if (!result) return
      selectionDraftActions.previewMarquee({
        coverage: result.coverage,
        base: draft.baseCoverage ?? createEmptyDocumentSelectionBase(createDocumentSelectionSpace(current)),
      })
      return
    }
    if (draft.target?.layerId !== buffered.target.layerId || draft.target.sourceAssetId !== buffered.target.sourceAssetId) return
    pendingFrameRef.current = null
    const current = getCurrentDocument()
    const result = marqueeCoverageForDocumentRect(current, buffered.target.layerId, buffered.shape, buffered.rect, buffered.target.sourceAssetId)
    if (!result) return
    const maskAsset = current.assets[buffered.target.sourceAssetId]
    selectionDraftActions.previewMarquee({
      coverage: result.coverage,
      base: draft.baseCoverage ?? createEmptySelectionBase(maskAsset?.width ?? result.coverage.width, maskAsset?.height ?? result.coverage.height),
    })
  }, [getCurrentDocument, selectionDraft, selectionDraftActions])

  const confirm = useCallback(async (): Promise<void> => {
    // Confirm 必须提交**最新**预览：等待在飞计算落定，并让 React 把 computed 落到 state。
    const pending = pendingRef.current
    if (pending) await pending.promise
    // pointerup 时 begin 的 dispatch 可能还没进 reducer；pendingFrame 会在下一次
    // selectionDraft 变化时 flush。这里等到 preview 真正出现，再落库。
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const current = selectionDraftRef.current
      // 必须等本次输入的新 coverage（stale 可能是上一个已确认选区）。
      if (current.status === 'preview' && current.coverage && current.coverageValidity === 'fresh' && !current.pending) break
      await new Promise<void>((resolve) => { setTimeout(resolve, 16) })
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    await selectionDraftActions.confirm()
  }, [selectionDraftActions])

  return {
    computeFromSource,
    materializeLasso,
    prepareMagneticEdgeMap,
    snapMagneticPoint: snapMagneticPointForDraft,
    runWandAt,
    beginMarquee,
    previewMarquee,
    confirm,
    cancel: () => {
      marqueeTargetRef.current = null
      selectionDraftActions.cancel()
    },
    setOperation: selectionDraftActions.setOperation,
    getSelectionOperation: () => selectionDraftRef.current.operation,
    setRefinement: selectionDraftActions.setRefinement,
    invalidate: () => {
      marqueeTargetRef.current = null
      selectionDraftActions.invalidate()
    },
  }
}



/** 把 data URL（矢量蒙版 SVG 投影）解码成源像素；失败时返回 undefined（不阻塞 UI）。 */
async function loadImageFromDataUrl(dataUrl: string): Promise<RgbaImage | undefined> {
  try {
    const response = await fetch(dataUrl)
    if (!response.ok) return undefined
    const pixels = await decodeSelectionPixels(await response.blob())
    return { width: pixels.width, height: pixels.height, data: pixels.data }
  } catch {
    return undefined
  }
}

async function loadDocumentImage(document: EditorDocument, assetId: string): Promise<RgbaImage | undefined> {
  const asset = document.assets[assetId]
  if (!asset) return undefined
  const bytes = await resolveAssetBytes(asset)
  if (!bytes) return undefined
  const pixels = await decodeSelectionPixels(bytes)
  return { width: pixels.width, height: pixels.height, data: pixels.data }
}

/** 资产字节：data URL 或外链都归一成 `Blob`（跨域失败时返回 undefined，不抛到 UI）。 */
async function resolveAssetBytes(asset: Pick<DocumentAsset, 'source'>): Promise<Blob | undefined> {
  const url = resolveDocumentAssetUrl(asset)
  if (!url) return undefined
  try {
    const response = await fetch(url)
    if (!response.ok) return undefined
    return await response.blob()
  } catch {
    return undefined
  }
}

/** 当前文档的状态版本（用于判断 draft 是否仍然对应当前目标）。 */
export function selectionTargetKey(documentId: string, layerId: string, sourceAssetId: string, sourceRevision: string): string {
  return `${documentId}|${layerId}|${sourceAssetId}|${sourceRevision}`
}
