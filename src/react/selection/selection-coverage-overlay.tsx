import { useEffect, useMemo, useRef, useState } from 'react'

import type { EditorDocument } from '../../core/index.js'
import type { SelectionDraftState } from './selection-draft-reducer.js'
import {
  SELECTION_BOUNDARY_COVERAGE_THRESHOLD,
  coverageDocumentRect,
  coveragePixelBounds,
  createCoverageTintPixels,
  documentRectToScreenRect,
} from './selection-overlay-geometry.js'
import type { ViewportState } from '../../engine/types.js'
import { SelectionAnts } from './selection-ants.js'
import { traceCoverageContours } from './selection-contour.js'
import { DOCUMENT_SCOPE_LAYER_ID, type MarqueeShape } from './selection-marquee.js'

/**
 * 选区覆盖层（CUT-01C-2 交付点 2）。
 *
 * 渲染纪律：
 * - **半透明覆盖 + 边界**：coverage 线性着色的位图 + 包围盒描边；
 * - **zoom/pan 一致**：文档矩形经 `pan + document*zoom` 映射（与视口同一约定）；
 * - **DPR 一致**：只有**画布分辨率**乘 `devicePixelRatio`，几何值仍是 CSS px；
 * - **增量重绘**：只在 `revision` / coverage 引用 / 视口 / 目标图层变化时重画这一块画布，
 *   不触发整屏重渲染，也不碰引擎渲染管线（避免与画笔预览/视口修复互相踩）。
 *
 * 用 DOM canvas 而不是 Leafer `sky` 层：引擎契约（`src/engine/contract.ts`）是冻结的，
 * 本卡不允许为覆盖层扩契约；DOM canvas 同样满足"只置脏自己、无整屏 forceRender"。
 */
export function SelectionCoverageOverlay({
  document,
  draft,
  viewport,
  suppressed = false,
  shape = 'rectangle',
}: {
  document: EditorDocument
  draft: SelectionDraftState
  viewport: ViewportState
  /**
   * FIX5b：拖拽过程中**只保留即时的 Marquee 指示框**。
   * 覆盖层是异步计算后才绘制的，拖拽中会落后于指示框，形成"两层且内层卡顿"的观感；
   * 因此拖拽期间暂停覆盖层，松手后再按最终覆盖度绘制一层准确结果。
   */
  suppressed?: boolean
  /** 选区形状（决定边沿虚线是矩形还是椭圆）。 */
  shape?: MarqueeShape
}): React.ReactNode {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const coverage = draft.coverage
  const layerId = draft.target?.layerId
  const targetDocumentId = draft.target?.documentId
  // 空覆盖度（例如刚 begin、还没拖出有效形状）不渲染覆盖层：否则会出现一层"存在但全透明"的画布，
  // 也会让"极小拖拽不产生选区"这类断言误判为有选区。
  const hasCoverage = useMemo(() => (coverage ? coveragePixelBounds(coverage) !== undefined : false), [coverage])
  // FIX9：按**真实覆盖度轮廓**画虚线（布尔运算后的不规则选区也能正确显示）。
  const contourLoops = useMemo(
    () => (coverage ? traceCoverageContours(coverage) : []),
    [coverage],
  )
  // 松手后的选区虚线框（PS 风格 marching ants）屏幕矩形。
  const [antsRect, setAntsRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !coverage || !layerId || targetDocumentId !== document.id) return
    // SEL-DOC-01：文档级选区的文档矩形 = 覆盖度包围盒**直接按文档像素**（不经 layer box 映射）。
    const isDocumentScope = layerId === DOCUMENT_SCOPE_LAYER_ID
    const assetOverride = isDocumentScope ? undefined : draft.target?.sourceAssetId
    const rect = isDocumentScope
      ? coveragePixelBounds(coverage)
      : coverageDocumentRect(document, layerId, coverage, 1, assetOverride)
    if (!rect) return
    // 绘制/定位用完整覆盖度（保留抗锯齿与羽化软边）：canvas 框与 `document/screen-rect` 同一矩形。
    // 另给**选区边界**语义（50% 覆盖度阈值）的属性：AA/羽化过渡带不算边界，
    // 否则同一逻辑选区在不同引擎（WebKit 亚像素拖拽）下会报出不同矩形。
    const boundsRect = isDocumentScope
      ? (coveragePixelBounds(coverage, SELECTION_BOUNDARY_COVERAGE_THRESHOLD) ?? rect)
      : (coverageDocumentRect(document, layerId, coverage, SELECTION_BOUNDARY_COVERAGE_THRESHOLD, assetOverride) ?? rect)
    const screen = documentRectToScreenRect(rect, viewport)
    const boundsScreen = documentRectToScreenRect(boundsRect, viewport)
    const dpr = typeof window === 'undefined' ? 1 : (window.devicePixelRatio || 1)
    const cssWidth = Math.max(1, Math.round(screen.width))
    const cssHeight = Math.max(1, Math.round(screen.height))
    canvas.style.left = `${screen.x}px`
    canvas.style.top = `${screen.y}px`
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`
    canvas.width = Math.max(1, Math.round(cssWidth * dpr))
    canvas.height = Math.max(1, Math.round(cssHeight * dpr))
    const context = canvas.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    // FIX8：选区**不再填充色块**，只显示边沿动态虚线（由 SVG `SelectionAnts` 绘制）。
    canvas.dataset.selectionRevision = String(draft.revision)
    // canvas 几何（与 `boundingBox()` 一致，供"对齐/DPR"类断言）
    canvas.dataset.selectionDocumentRect = `${rect.x},${rect.y},${rect.width},${rect.height}`
    canvas.dataset.selectionScreenRect = `${screen.x},${screen.y},${screen.width},${screen.height}`
    setAntsRect({ x: screen.x, y: screen.y, width: screen.width, height: screen.height })
    // 选区**边界**（50% 覆盖度阈值，忽略 AA/羽化过渡带；供选框几何断言）
    canvas.dataset.selectionBoundsDocumentRect = `${boundsRect.x},${boundsRect.y},${boundsRect.width},${boundsRect.height}`
    canvas.dataset.selectionBoundsScreenRect = `${boundsScreen.x},${boundsScreen.y},${boundsScreen.width},${boundsScreen.height}`
  }, [coverage, draft.revision, document, layerId, targetDocumentId, suppressed, viewport.pan.x, viewport.pan.y, viewport.zoom])

  if (!coverage || !hasCoverage || !layerId || targetDocumentId !== document.id) return null
  // 拖拽中由 `.canvasforge-marquee-draft` 指示框承担即时反馈；覆盖层暂不渲染（避免双层/滞后）。
  if (suppressed) return null

  return (
    <>
      <canvas
        ref={canvasRef}
        className="canvasforge-selection-coverage"
        data-canvasforge-region="selection-coverage"
        data-selection-layer={layerId}
        data-selection-scope={layerId === DOCUMENT_SCOPE_LAYER_ID ? 'document' : 'mask'}
        data-selection-revision={draft.revision}
        aria-hidden="true"
      />
      {antsRect && (
        <SelectionAnts
          region="selection-ants"
          rect={antsRect}
          shape={shape}
          paths={(() => {
            if (!coverage) return undefined
            const bounds = coveragePixelBounds(coverage)
            if (!bounds || bounds.width <= 0 || bounds.height <= 0) return undefined
            const scaleX = antsRect.width / bounds.width
            const scaleY = antsRect.height / bounds.height
            const mapped = contourLoops
              .map((loop) => {
                if (loop.length === 0) return undefined
                const parts = loop.map(([x, y], index) => {
                  const sx = ((x - bounds.x) * scaleX).toFixed(2)
                  const sy = ((y - bounds.y) * scaleY).toFixed(2)
                  return `${index === 0 ? 'M' : 'L'}${sx} ${sy}`
                })
                return `${parts.join(' ')} Z`
              })
              .filter((value): value is string => Boolean(value))
            return mapped.length > 0 ? mapped : undefined
          })()}
        />
      )}
    </>
  )
}
