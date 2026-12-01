/**
 * Warp 应用编排（WARP-02）。
 *
 * "应用"是唯一会写文档的动作，因此这里把顺序写死并逐条校验：
 *
 *   1. 会话必须仍在 editing，且身份未变（切文档/换图层/源资产被替换 → 直接放弃）；
 *   2. 文档 revision 必须等于进入草稿时的 `baseRevision`（用户期间做了别的编辑 → 冲突）；
 *   3. 交给 Processor 做高质量重采样（失败/过期 → 保留草稿，提示但**不写文档**）；
 *   4. 结果再校验一次 revision，然后作为**一笔** History 事务落盘。
 *
 * 之所以要在步骤 3 前后各校验一次：重采样是异步的，期间用户完全可能在别的标签页/别的按钮
 * 上又改了一次文档。只校验开头会写出覆盖别人编辑的结果。
 */

import type { LocalWarpDefinition } from '../../core/index.js'
import type { AssetResult, ImageProcessor, LocalWarpInput } from '../../processor/index.js'
import { buildWarpGridRequest } from './warp-processor-bridge.js'
import { isWarpResultFresh, type WarpSessionState } from './warp-session.js'

/** 应用所需的宿主能力（Provider 注入；测试可用假实现）。 */
export interface WarpApplyHost {
  /** 当前文档 revision（每次提交后递增）。 */
  currentRevision(): number
  /** 读取源资产字节。 */
  readAsset(assetId: string): Promise<{ blob: Blob; width: number; height: number; mimeType: string } | undefined>
  /** 读取选择/Mask 资产（可选；缺省表示整图受影响）。 */
  readMask?(assetId: string): Promise<{ blob: Blob; width: number; height: number; mimeType: string } | undefined>
  /** 以一笔 History 提交派生资产并替换图层图像源。 */
  commit(layerId: string, result: AssetResult, label: string): Promise<void>
}

export type WarpApplyOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: WarpApplyFailure; readonly message?: string }

export type WarpApplyFailure =
  /** 会话已不在编辑态（用户取消 / 已应用）。 */
  | 'inactive'
  /** 文档 revision 与草稿基线不一致。 */
  | 'staleRevision'
  /** 宿主目标（文档/图层/源资产）已经变了。 */
  | 'targetChanged'
  /** 源资产读不到。 */
  | 'missingAsset'
  /** Processor 明确不支持该操作。 */
  | 'unsupported'
  /** Processor 失败（message 里保留 Rust 结构化码）。 */
  | 'processorFailed'

/**
 * 执行一次 Warp 应用。
 *
 * 不抛异常：所有失败都以 `reason` 返回，调用方据此显示提示并**保留草稿**，
 * 避免用户白拖一遍。
 */
export async function applyWarpDraft(
  state: WarpSessionState,
  processor: ImageProcessor | undefined,
  host: WarpApplyHost,
): Promise<WarpApplyOutcome> {
  if (state.status !== 'editing' || !state.draft || !state.identity) return { ok: false, reason: 'inactive' }
  const { draft, identity } = state

  // 1) 目标未变 + 基线 revision 未变。
  const revision = host.currentRevision()
  if (String(revision) !== identity.baseRevision) return { ok: false, reason: 'staleRevision' }
  if (draft.documentId !== identity.documentId
    || draft.layerId !== identity.layerId
    || draft.sourceAssetId !== identity.sourceAssetId
    || draft.sourceRevision !== identity.sourceRevision) {
    return { ok: false, reason: 'targetChanged' }
  }

  if (!processor) return { ok: false, reason: 'unsupported' }
  // 'transparent' 边界模式尚未在 Rust 侧实现：显式拒绝而不是静默按 clamp 渲染出不同结果。
  if (draft.edgeMode !== 'clamp') return { ok: false, reason: 'unsupported' }

  // 2) 读源（与可选 mask）。
  const source = await host.readAsset(identity.sourceAssetId)
  if (!source) return { ok: false, reason: 'missingAsset' }
  const mask = draft.maskAssetId && host.readMask ? await host.readMask(draft.maskAssetId) : undefined

  // 3) 高质量重采样。
  let result: AssetResult
  try {
    // Processor 把能力做成**具名可选方法**（`localWarp?`），与 `blurMask?` 等同构：
    // 后端没实现时是 `undefined`，而不是抛一个泛化异常。
    if (!processor.localWarp) return { ok: false, reason: 'unsupported' }
    const input: LocalWarpInput = {
      source: {
        assetId: identity.sourceAssetId,
        blob: source.blob,
        width: source.width,
        height: source.height,
        mimeType: source.mimeType,
      },
      // Rust 侧要求 (columns-1)×(rows-1) 个单元格，换算在 bridge 内完成。
      // 边界模式目前只有 clamp（WARP-03）；'transparent' 已在上面显式拒绝。
      grid: buildWarpGridRequest(draft),
      boundaryMode: 'clamp',
      // 有 mask 时限定受影响像素（Rust 保证覆盖率 0 的像素逐字节不变）。
      ...(mask
        ? {
          mask: {
            assetId: draft.maskAssetId as string,
            blob: mask.blob,
            width: mask.width,
            height: mask.height,
            mimeType: mask.mimeType,
          },
        }
        : {}),
    }
    result = await processor.localWarp(input)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/UNSUPPORTED_OPERATION|not available|unavailable/i.test(message)) {
      return { ok: false, reason: 'unsupported', message }
    }
    return { ok: false, reason: 'processorFailed', message }
  }

  // 4) 落盘前再确认一次：异步期间文档可能已被别人改过。
  if (host.currentRevision() !== revision || !isWarpResultFresh(state, {
    documentId: identity.documentId,
    layerId: identity.layerId,
    sourceRevision: identity.sourceRevision,
    warpRevision: draft.warpRevision,
    algorithmVersion: draft.algorithmVersion,
  })) {
    return { ok: false, reason: 'staleRevision' }
  }

  await host.commit(identity.layerId, result, 'Local warp')
  return { ok: true }
}

/** 会话草稿是否含有可应用的几何变化（无变化时不应调用 `applyWarpDraft`）。 */
export function hasWarpGeometryChange(draft: LocalWarpDefinition | null, epsilon = 1e-6): boolean {
  if (!draft) return false
  return draft.controlPoints.some((point) => (
    Math.abs(point.position.x - point.source.x) > epsilon
    || Math.abs(point.position.y - point.source.y) > epsilon
  ))
}