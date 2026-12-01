import type { EditorDocument } from '../../core/index.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { SelectionRaster } from '../../core/selection/index.js'
import type { LayerMask } from '../../core/document/mask-types.js'
import { createDuplicateLayerPatches } from '../../core/document/layer-tree.js'
import { createEmptyDocument } from '../../core/index.js'
import { resampleLayerCoverageToDocumentSpace } from './selection-document-space.js'
import {
  composeDocumentImage,
  encodeRgbaImagePng,
  prepareWandCompositionAssets,
  type RgbaImage,
  type WandAssetResolver,
} from './selection-wand.js'
import { createBrowserAssetResolver } from '../export/export-document.js'
import {
  combineMaskWithSelection,
  createSelectionToMaskPayload,
  resolveMaskSpaceCoverage,
  type SelectionToMaskMode,
} from './selection-mask-operations.js'
import { maskSelectionAssetId } from './selection-mask-confirm.js'

/**
 * SELECT-MASK-OUTPUT-01：Selection → Mask 的**输出策略**（落点）维度。
 *
 * `mode`（new/replace/add/subtract/intersect）是**合成方式**，本文件新增的 `output`
 * 是**落点**，两者正交、互不替代：
 * - `current-layer`：现有行为（写当前图层 mask）；
 * - `new-layer-mask`：复制当前图层，**只给副本挂 mask**，原图层零补丁；
 * - `new-layer-alpha` / `new-document`：需要先异步烘焙派生 alpha，再走同步 builder；缺输入时显式 pending；
 * - `selection`：等价 Mask→Selection，由调用方复用既有路径（此处只做委托标记）。
 */
export type SelectionToMaskOutput = 'current-layer' | 'new-layer-mask' | 'new-layer-alpha' | 'new-document' | 'selection'

export const SELECTION_TO_MASK_OUTPUTS: readonly SelectionToMaskOutput[] = [
  'current-layer',
  'new-layer-mask',
  'new-layer-alpha',
  'new-document',
  'selection',
]

export interface SelectionToMaskOutputPayload {
  readonly output: SelectionToMaskOutput
  /** 单次 applyPatches 的全部补丁（= 一笔 History）。error/delegate 时为空。 */
  readonly patches: readonly DocumentPatch[]
  readonly layerId?: string
  readonly combined?: SelectionRaster
  readonly error?: string
  /** 需要调用方复用既有路径（目前只有 `selection`：Mask→Selection）。 */
  readonly delegate?: 'mask-to-selection'
  /** 输出策略尚未实现（缺少烘焙输入时显式 pending，不静默降级）。 */
  readonly pending?: boolean
  /** new-document：宿主通过 `onRequestNewDocument` 接收的新文档（主文档零补丁）。 */
  readonly newDocument?: EditorDocument
  /** new-layer-alpha：派生 alpha 资产 id。 */
  readonly bakedAssetId?: string
}

export interface SelectionToMaskOutputInput {
  readonly document: EditorDocument
  readonly layerId: string
  readonly selection: SelectionRaster
  readonly existingMaskCoverage?: SelectionRaster
  /** 合成方式；`new-layer-mask` 会按副本是否携带 mask 自动降级为 replace。 */
  readonly mode: SelectionToMaskMode
  readonly output: SelectionToMaskOutput
  readonly encode: (coverage: SelectionRaster) => string
  /** new-layer-alpha / new-document 的派生图（异步编排阶段烘焙好再传入；缺失 ⇒ pending）。 */
  readonly bakedAlpha?: BakedLayerAlpha
  /** new-layer-alpha：烘焙后用 `remove-mask` 移除副本上的 mask（默认 true）。 */
  readonly bakeMask?: boolean
  /** 新文档名称（new-document 输出；缺省 `document.name` + 后缀）。 */
  readonly newDocumentName?: string
  /** new-layer-mask：保留原 mask 到副本（复制原 mask 并与选区组合）。 */
  readonly keepOriginalMask?: boolean
}

/** 命令层选项：合成方式 + 烘焙/保留原 mask 复选。 */
export interface SelectionToMaskOutputOptions {
  readonly mode?: SelectionToMaskMode
  /** new-layer-alpha：烘焙后移除副本上的 mask（默认 true）。 */
  readonly bakeMask?: boolean
  /** new-layer-mask：保留原 mask 到副本（复制原 mask 并与选区组合）。 */
  readonly keepOriginalMask?: boolean
}

/** 派生 alpha 图（文档空间 RGBA PNG：源像素 RGB × combined coverage alpha）。 */
export interface BakedLayerAlpha {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}

/** 派生 alpha 烘焙：不改 RGB，只把 combined coverage 乘进 alpha（straight alpha）。 */
export function bakeSelectionAlphaIntoLayer(input: {
  readonly layer: RgbaImage
  readonly coverage: { readonly width: number; readonly height: number; readonly coverage: Uint8Array }
}): RgbaImage {
  const { layer, coverage } = input
  const width = Math.min(layer.width, coverage.width)
  const height = Math.min(layer.height, coverage.height)
  const output: RgbaImage = { width: layer.width, height: layer.height, data: new Uint8ClampedArray(layer.data) }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * layer.width + x) * 4
      const alpha = output.data[index + 3]!
      const mask = coverage.coverage[y * coverage.width + x]!
      output.data[index + 3] = Math.round(alpha * mask / 255)
    }
  }
  return output
}

/** 单图层 RGBA 渲染（文档空间、透明背景）：复用 wand 的合成路径，不新增 alpha 公式。 */
export async function renderLayerRgbaForBake(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly resolver?: WandAssetResolver
}): Promise<RgbaImage | undefined> {
  const { document, layerId } = input
  try {
    const resolver = input.resolver ?? createBrowserAssetResolver(document)
    const prepared = await prepareWandCompositionAssets(document, resolver, [layerId])
    const composed = await composeDocumentImage({
      document,
      images: prepared.images,
      maskImages: prepared.maskImages,
      layerImages: prepared.layerImages,
      layerIds: [layerId],
      background: 'transparent',
      yieldControl: async () => {},
    })
    return composed.image
  } catch {
    return undefined
  }
}

/** 选区覆盖度 → 文档空间覆盖度（content 作用域直接可用；mask 作用域按图层资产反向重采样）。 */
export function resolveDocumentSpaceCoverage(input: {
  readonly document: EditorDocument
  readonly layerId: string
  readonly assetId: string
  readonly selection: SelectionRaster
}): SelectionRaster | undefined {
  const { document, layerId, assetId, selection } = input
  if (selection.width === document.canvas.width && selection.height === document.canvas.height) return selection
  try {
    return resampleLayerCoverageToDocumentSpace({ document, layerId, assetId, coverage: selection })
  } catch {
    return undefined
  }
}

function empty(output: SelectionToMaskOutput, error: string, layerId?: string): SelectionToMaskOutputPayload {
  return { output, patches: [], error, layerId }
}

/** 找出复制补丁里副本图层的 mask（副本不在 document.layers 里，只能从 add 补丁读取）。 */
function clonedMaskFlag(patches: readonly DocumentPatch[], clonedId: string): boolean {
  for (const patch of patches) {
    if (patch.op === 'add' && patch.path.length === 2 && patch.path[0] === 'layers' && patch.path[1] === clonedId) {
      const value = patch.value as { mask?: { assetId?: string } } | undefined
      return Boolean(value?.mask?.assetId)
    }
  }
  return false
}

/**
 * 计算 Selection → Mask 的输出补丁。
 *
 * 所有输出都返回**一组合并补丁**：调用方一次 `applyPatches` 即一笔 History；
 * 出错/委托时 `patches` 为空（不写文档、不产生 History）。
 */
export function createSelectionToMaskOutputPayload(input: SelectionToMaskOutputInput): SelectionToMaskOutputPayload {
  const { document, layerId, output } = input

  if (output === 'selection') {
    return { output, patches: [], delegate: 'mask-to-selection' }
  }

  if (output === 'new-layer-alpha') {
    return createNewLayerAlphaPayload(input)
  }

  if (output === 'new-document') {
    // 纯增量：新文档由宿主通过 `EditorWorkspaceProps.onRequestNewDocument` 接收并切换；
    // 这里只构造文档对象（不产生主 History 补丁）。
    if (!input.bakedAlpha) {
      return { output, patches: [], pending: true, error: 'SELECTION_TO_MASK_OUTPUT_PENDING:new-document' }
    }
    const duplicated = createDuplicateLayerPatches(document, layerId)
    const clonedId = duplicated.duplicatedLayerId
    if (!clonedId) return empty(output, `Cannot duplicate layer: ${layerId}`, layerId)
    const documentCopy = createDocumentFromBakedLayer({
      source: document,
      duplicatedPatches: duplicated.patches,
      clonedLayerId: clonedId,
      bakedAlpha: input.bakedAlpha,
      name: input.newDocumentName ?? `${document.id} · selection`,
    })
    if (!documentCopy) return empty(output, 'SELECTION_TO_MASK_OUTPUT_FAILED:new-document', layerId)
    return { output, patches: [], layerId: clonedId, newDocument: documentCopy }
  }

  if (output === 'current-layer') {
    const payload = createSelectionToMaskPayload(input)
    if (payload.error) return empty(output, payload.error, layerId)
    return {
      output,
      layerId,
      combined: payload.combined,
      patches: [payload.assetPatch, ...payload.maskPatches],
    }
  }

  // output === 'new-layer-mask'
  // 复制当前图层，**只给副本挂 mask**：原图层/原 mask 零补丁（duplicate 补丁只新增副本）。
  const duplicate = createDuplicateLayerPatches(document, layerId)
  const clonedId = duplicate.duplicatedLayerId
  if (!clonedId || duplicate.patches.length === 0) {
    return empty(output, `Cannot duplicate layer: ${layerId}`, layerId)
  }
  const sourceLayer = document.layers[layerId]!
  const sourceMaskAssetId = sourceLayer.type === 'image' ? sourceLayer.mask?.assetId : undefined
  const resolved = resolveMaskSpaceCoverage({
    document,
    layerId,
    maskAssetId: sourceMaskAssetId ?? (sourceLayer.type === 'image' ? sourceLayer.assetId : layerId),
    selection: input.selection,
  })
  if (resolved.error) return empty(output, resolved.error, clonedId)
  // keepOriginalMask=true ⇒ 副本保留原 mask（把原 mask 覆盖度与选区按 mode 组合）；
  // 否则副本 mask 只包含选区（等价 PS 的 New Layer with Layer Mask）。
  const combined = input.keepOriginalMask && sourceMaskAssetId && input.existingMaskCoverage
    ? combineMaskWithSelection({ existing: input.existingMaskCoverage, incoming: resolved.coverage, mode: input.mode === 'new' ? 'replace' : input.mode })
    : { coverage: resolved.coverage }
  if (combined.error) return empty(output, combined.error, clonedId)
  const clonedAssetId = maskSelectionAssetId(clonedId)
  const dataUrl = input.encode(combined.coverage)
  const clonedAsset = {
    id: clonedAssetId,
    kind: 'image' as const,
    mimeType: 'image/png',
    source: { kind: 'data' as const, data: dataUrl },
    width: combined.coverage.width,
    height: combined.coverage.height,
  }
  const assetPatch: DocumentPatch = document.assets[clonedAssetId]
    ? { op: 'replace', path: ['assets', clonedAssetId], value: clonedAsset }
    : { op: 'add', path: ['assets', clonedAssetId], value: clonedAsset }
  const revision = {
    id: `${clonedAssetId}:selection-to-mask`,
    origin: 'human' as const,
    sourceRevision: `${clonedAssetId}:source`,
  }
  const maskPatches: DocumentPatch[] = [
    {
      op: 'replace',
      path: ['layers', clonedId, 'mask'],
      value: {
        id: `${clonedId}:mask`,
        assetId: clonedAssetId,
        inverted: false,
        linked: true,
        enabled: true,
        origin: 'human',
        revision,
      } as unknown as LayerMask,
    },
  ]
  return {
    output,
    layerId: clonedId,
    combined: combined.coverage,
    patches: [...duplicate.patches, assetPatch, ...maskPatches],
  }
}

function createNewLayerAlphaPayload(input: SelectionToMaskOutputInput): SelectionToMaskOutputPayload {
  const { document, layerId, output } = input
  if (!input.bakedAlpha) {
    return { output, patches: [], pending: true, error: 'SELECTION_TO_MASK_OUTPUT_PENDING:new-layer-alpha' }
  }
  const duplicate = createDuplicateLayerPatches(document, layerId)
  const clonedId = duplicate.duplicatedLayerId
  if (!clonedId || duplicate.patches.length === 0) return empty(output, `Cannot duplicate layer: ${layerId}`, layerId)
  const bakedAssetId = `${clonedId}:baked-alpha`
  const bakedAsset = {
    id: bakedAssetId,
    kind: 'image' as const,
    mimeType: 'image/png',
    source: { kind: 'data' as const, data: input.bakedAlpha.dataUrl },
    width: input.bakedAlpha.width,
    height: input.bakedAlpha.height,
  }
  const assetPatch: DocumentPatch = document.assets[bakedAssetId]
    ? { op: 'replace', path: ['assets', bakedAssetId], value: bakedAsset }
    : { op: 'add', path: ['assets', bakedAssetId], value: bakedAsset }
  // 已烘焙的派生层不应再挂 mask；直接从 clone 的 add 补丁里剥掉 mask。
  // remove 一个实际不存在的路径会让整批 patch 回滚，因此先剥离再 add。
  const duplicatePatches = duplicate.patches.map((patch) => {
    if (patch.op === 'add' && patch.path.length === 2 && patch.path[0] === 'layers' && patch.path[1] === clonedId) {
      const value = patch.value as Record<string, unknown>
      if (value.mask) {
        const { mask: _mask, ...rest } = value
        return { ...patch, value: rest } as DocumentPatch
      }
    }
    return patch
  })
  const patches: DocumentPatch[] = [
    ...duplicatePatches,
    assetPatch,
    { op: 'replace', path: ['layers', clonedId, 'assetId'], value: bakedAssetId },
    { op: 'replace', path: ['layers', clonedId, 'size'], value: { width: input.bakedAlpha.width, height: input.bakedAlpha.height } },
  ]
  return { output, layerId: clonedId, patches, bakedAssetId }
}

/** 从复制补丁里取出副本图层对象（副本不在 document.layers 中）。 */
function clonedLayerFromPatches(patches: readonly DocumentPatch[], clonedId: string): Record<string, unknown> | undefined {
  for (const patch of patches) {
    if (patch.op === 'add' && patch.path.length === 2 && patch.path[0] === 'layers' && patch.path[1] === clonedId) {
      return patch.value as Record<string, unknown>
    }
  }
  return undefined
}

function createDocumentFromBakedLayer(input: {
  readonly source: EditorDocument
  readonly duplicatedPatches: readonly DocumentPatch[]
  readonly clonedLayerId: string
  readonly bakedAlpha: BakedLayerAlpha
  readonly name: string
}): EditorDocument | undefined {
  const { source, duplicatedPatches, clonedLayerId, bakedAlpha, name } = input
  const layerValue = clonedLayerFromPatches(duplicatedPatches, clonedLayerId)
  if (!layerValue) return undefined
  const document = createEmptyDocument({ id: `${source.id}:selection-output`, name, width: bakedAlpha.width, height: bakedAlpha.height, background: '#ffffff' })
  const assetId = `${clonedLayerId}:baked-alpha`
  document.assets[assetId] = {
    id: assetId,
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: bakedAlpha.dataUrl },
    width: bakedAlpha.width,
    height: bakedAlpha.height,
  }
  const { mask: _mask, clipping: _clipping, ...rest } = layerValue as Record<string, unknown>
  const layer = {
    ...rest,
    id: clonedLayerId,
    parentId: null,
    assetId,
    size: { width: bakedAlpha.width, height: bakedAlpha.height },
  } as unknown as EditorDocument['layers'][string]
  document.layers = { [clonedLayerId]: layer }
  document.rootLayerIds = [clonedLayerId]
  return document
}

/**
 * 异步编排：new-layer-alpha / new-document 需要先把图层 RGBA 渲染出来并烘焙 alpha。
 * 其它输出直接走同步 builder。全部返回一次 applyPatches 的补丁或新文档。
 */
export async function createSelectionToMaskOutputPayloadAsync(
  input: SelectionToMaskOutputInput & { readonly resolver?: WandAssetResolver },
): Promise<SelectionToMaskOutputPayload> {
  if (input.output !== 'new-layer-alpha' && input.output !== 'new-document') {
    return createSelectionToMaskOutputPayload(input)
  }
  const layer = input.document.layers[input.layerId]
  if (!layer || layer.type !== 'image') return empty(input.output, `Layer is not an image: ${input.layerId}`, input.layerId)
  const documentCoverage = resolveDocumentSpaceCoverage({
    document: input.document,
    layerId: input.layerId,
    assetId: layer.assetId,
    selection: input.selection,
  })
  if (!documentCoverage) return empty(input.output, 'SELECTION_TO_MASK_OUTPUT_UNSUPPORTED_SPACE', input.layerId)
  const rendered = await renderLayerRgbaForBake({ document: input.document, layerId: input.layerId, resolver: input.resolver })
  if (!rendered) return empty(input.output, 'SELECTION_TO_MASK_OUTPUT_RENDER_FAILED', input.layerId)
  const baked = bakeSelectionAlphaIntoLayer({ layer: rendered, coverage: documentCoverage })
  const dataUrl = await encodeRgbaImagePng(baked)
  if (!dataUrl) return empty(input.output, 'SELECTION_TO_MASK_OUTPUT_RENDER_FAILED', input.layerId)
  return createSelectionToMaskOutputPayload({
    ...input,
    bakedAlpha: { dataUrl, width: baked.width, height: baked.height },
  })
}
