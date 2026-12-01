/**
 * MASK-PREVIEW-02：Mask 实时预览的**文档底图**。
 *
 * ## 为什么需要它
 *
 * 预览此前只画"当前图层原图 × Mask"，被抠掉的部分直接露棋盘。
 * 但在真实文档里，抠掉之后看到的是**下层图层**——这才是用户判断边缘质量的依据。
 *
 * ## 底图语义
 *
 * 底图 = **排除当前被编辑图层**后的文档合成结果（透明背景）。
 * 排除而不是"隐藏"是刻意的：编辑器里该图层正在被编辑，它的像素由前景部分负责，
 * 若底图里再算一次就会出现双重叠加。
 *
 * ## 性能约束
 *
 * 预览每 200ms 轮询一次。合成走 `composeDocumentImage` 的**时间片**实现
 * （`chunkBudgetMs`），避免大图把主线程卡死；同一文档 revision 下结果可复用。
 */

import type { EditorDocument } from '../../../core/index.js'
import {
  composeDocumentImage,
  prepareWandCompositionAssets,
  type RgbaImage,
} from '../../selection/selection-wand.js'
import { createBrowserAssetResolver } from '../../export/export-document.js'

/** 底图抓取结果；失败时返回 `undefined`（预览退化为旧行为，绝不阻塞编辑）。 */
export interface MaskPreviewDocumentBackdrop {
  readonly image: RgbaImage
  /** 用于缓存失效的键：文档 revision + 被排除图层。 */
  readonly key: string
}

/**
 * 计算底图缓存键。
 *
 * 只把**影响合成结果**的因素计入：文档 revision、被排除图层、文档尺寸。
 * 不加时间戳——否则每轮都会重算，200ms 轮询下开销不可接受。
 */
export function maskPreviewBackdropKey(
  document: EditorDocument,
  excludedLayerId: string | null,
): string {
  return [
    document.id,
    document.metadata.revision ?? 0,
    document.canvas.width,
    document.canvas.height,
    excludedLayerId ?? '',
  ].join('|')
}

/**
 * 收集文档中**除被排除图层外**所有可见图层的 id。
 *
 * 返回 `undefined` 表示"无法安全地做底图"（例如文档为空），
 * 调用方应退回旧的单层预览，而不是画一张空白底。
 */
export function backgroundLayerIds(
  document: EditorDocument,
  excludedLayerId: string | null,
): readonly string[] | undefined {
  const ids: string[] = []
  // 组图层本身不是可合成叶子，`composeDocumentImage` 会自行展开；这里只收叶子。
  for (const [layerId, layer] of Object.entries(document.layers)) {
    if (!layer || layer.visible === false) continue
    if (layerId === excludedLayerId) continue
    if (layer.type !== 'image' && layer.type !== 'shape' && layer.type !== 'text') continue
    ids.push(layerId)
  }
  return ids.length > 0 ? ids : undefined
}

/**
 * 抓取文档底图。
 *
 * 任何失败都返回 `undefined`：底图是**增强项**，失败只应让预览退回旧行为，
 * 不能因为底层资源问题让整个 Mask 编辑器不可用。
 */
export async function captureMaskPreviewBackdrop(input: {
  readonly document: EditorDocument
  readonly excludedLayerId: string | null
}): Promise<MaskPreviewDocumentBackdrop | undefined> {
  const { document, excludedLayerId } = input
  const layerIds = backgroundLayerIds(document, excludedLayerId)
  // 没有其他可见图层 ⇒ 底图就是"什么都没"，交给旧行为（棋盘）。
  if (!layerIds) return undefined

  try {
    const missing: string[] = []
    const prepared = await prepareWandCompositionAssets(
      document,
      createBrowserAssetResolver(document),
      layerIds,
      (resource) => {
        const entry = resource.assetId ?? resource.layerId ?? 'unknown'
        if (!missing.includes(entry)) missing.push(entry)
      },
    )
    // 资源缺失时**不画半张底图**：缺层的底图会让用户误判边缘质量。
    // 宁可退回单层预览（棋盘），也不给一个"少了几层"的假象。
    if (missing.length > 0) return undefined

    const composed = await composeDocumentImage({
      document,
      images: prepared.images,
      layerIds,
      maskImages: prepared.maskImages,
      layerImages: prepared.layerImages,
      background: 'transparent',
    })
    return { image: composed.image, key: maskPreviewBackdropKey(document, excludedLayerId) }
  } catch {
    // 底图失败不影响编辑：调用方退回单层预览。
    return undefined
  }
}