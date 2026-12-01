import type { EditorContextValue } from '../editor/editor-context.js'
import { createWarpEntry } from '../warp/warp-integration.js'

/**
 * 变形/贴图入口的失败原因。
 *
 * 与 warp-integration / texture-apply 里的 reason 一一对应，只是去掉了调用方各自的命名差异。
 */
export type LayerEntryFailure =
  | 'noImageLayer'
  | 'layerLocked'
  | 'noSourceAsset'
  | 'svgSource'
  | 'noDimension'
  | 'unsupported'

/**
 * 入口判定结果；`enabled` 为 false 时 `failure` 一定有值。
 *
 * `targetLayerId` 可选：图层右键菜单判定的是**右键点中的那个图层**，不是当前选区；
 * 传了就只查它，不传才按「编辑目标 → 选区」的顺序解析。
 */
export interface LayerEntryGate {
  readonly enabled: boolean
  readonly layerId?: string
  readonly failure?: LayerEntryFailure
}

/**
 * 入口目标图层：编辑目标优先，再看选区里的第一个图片图层。
 *
 * 必须是 `.find` 而不是 `.some`：beginWarp()/beginTexture() 取的是第一个候选。
 * 用 `.some` 会在「选区里第一个图层不是图片、后面某个是图片」时判定为可用，
 * 而真实入口仍然失败——菜单亮着、点了只弹提示，正是这条分支要消灭的分叉。
 */
export function resolveEntryLayerId(context: EditorContextValue): string | undefined {
  const candidateIds = [context.editTarget?.layerId, ...context.selection]
  return candidateIds.find((id): id is string => {
    if (typeof id !== 'string') return false
    return context.document.layers[id]?.type === 'image'
  })
}

/**
 * 目标图层是否满足逐像素重算的前置条件。
 *
 * 与 createWarpEntry / createTextureEntry 的前置检查同源：锁定图层、SVG 源、
 * 缺尺寸的资产都必须在入口处拒绝——否则草稿能开、却永远应用不了。
 */
export function checkLayerEntry(context: EditorContextValue, layerId: string): LayerEntryFailure | undefined {
  const layer = context.document.layers[layerId]
  if (layer === undefined) return 'noImageLayer'
  if (layer.type !== 'image') return 'noImageLayer'
  if (layer.locked === true) return 'layerLocked'
  const asset = layer.assetId === undefined ? undefined : context.document.assets[layer.assetId]
  if (asset === undefined) return 'noSourceAsset'
  if (asset.mimeType === 'image/svg+xml') return 'svgSource'
  const width = asset.width
  const height = asset.height
  if (!(typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0)) return 'noDimension'
  return undefined
}

/** 局部变形入口：目标可重采样 + 后端实现并声明了 local-warp。 */
export function warpEntryGate(context: EditorContextValue, targetLayerId?: string): LayerEntryGate {
  const layerId = targetLayerId ?? resolveEntryLayerId(context)
  if (layerId === undefined) return { enabled: false, failure: 'noImageLayer' }
  const failure = checkLayerEntry(context, layerId)
  if (failure !== undefined) return { enabled: false, layerId, failure }
  /*
   * capabilities 与可选方法是两件事：后端可以声明 'local-warp' 却没实现 localWarp()
   * （ImageProcessor 把两者分开声明）。只查 capability 会让草稿开得出来、应用时
   * 才以 'unsupported' 失败——图层右键菜单早就同时查了两者，这里必须一致。
   */
  if (typeof context.processor?.localWarp !== 'function') return { enabled: false, layerId, failure: 'unsupported' }
  if (context.processor.capabilities.has('local-warp') !== true) return { enabled: false, layerId, failure: 'unsupported' }
  /*
   * 这个 gate 在 render 期间被菜单调用：文档若缺 metadata.revision 之类的前置字段，
   * createWarpEntry 会抛错，抛出去就是整条菜单栏白屏。判定的职责是"能不能进"，
   * 不是替入口报错——异常一律折算成不可进，真正的入口自己会给出理由。
   */
  let entry
  try {
    entry = createWarpEntry(context.document, layerId)
  } catch {
    return { enabled: false, layerId, failure: 'noSourceAsset' }
  }
  if (!entry.ok) return { enabled: false, layerId, failure: entryFailureOf(entry.reason) }
  return { enabled: true, layerId }
}

/** 贴图入口：目标可重采样 + 后端实现并声明了 texture-composite。 */
export function textureEntryGate(context: EditorContextValue, targetLayerId?: string): LayerEntryGate {
  const layerId = targetLayerId ?? resolveEntryLayerId(context)
  if (layerId === undefined) return { enabled: false, failure: 'noImageLayer' }
  const failure = checkLayerEntry(context, layerId)
  if (failure !== undefined) return { enabled: false, layerId, failure }
  if (typeof context.processor?.textureComposite !== 'function') return { enabled: false, layerId, failure: 'unsupported' }
  if (context.processor.capabilities.has('texture-composite') !== true) return { enabled: false, layerId, failure: 'unsupported' }
  return { enabled: true, layerId }
}

function entryFailureOf(reason: string): LayerEntryFailure {
  if (reason === 'locked') return 'layerLocked'
  if (reason === 'noAsset') return 'noSourceAsset'
  if (reason === 'svgSource') return 'svgSource'
  if (reason === 'noDimension') return 'noDimension'
  return 'noImageLayer'
}
