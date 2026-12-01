import type { DocumentAsset, EditorDocument, EditorLayer } from './types.js'
import type { DocumentPatch } from '../../engine/types.js'
import type { SelectionState } from '../selection/selection-types.js'

export type MaskOrigin = 'ai' | 'human' | 'mixed'

export interface MaskRevision {
  id: string
  origin: MaskOrigin
  sourceRevision: string
  parentRevision?: string
  algorithm?: string
}

export interface LayerMask {
  id: string
  assetId?: string
  /** Immutable pre-edit mask used by Restore brush operations. */
  originalAssetId?: string
  sourceLayerId?: string
  inverted: boolean
  mode?: 'alpha' | 'luminance'
  /** Persistent mask application strength; separate from editor overlay opacity. */
  strength?: number
  linked?: boolean
  enabled?: boolean
  origin?: MaskOrigin
  revision?: MaskRevision
  refinement?: MaskRefinement
}

/** Non-destructive edge refinement parameters applied by the image processor. */
export interface MaskRefinement {
  smooth: number
  feather: number
  contrast: number
  shiftEdge: number
}

export interface RasterMaskAttachment {
  asset: DocumentAsset
  sourceRevision: string
  origin?: MaskOrigin
  revisionId?: string
  algorithm?: string
}

export interface SelectionMaskOptions {
  origin?: MaskOrigin
  revisionId?: string
  algorithm?: string
}

export interface MaskStateUpdate {
  enabled?: boolean
  inverted?: boolean
  refinement?: Partial<MaskRefinement>
}

export function createUpdateMaskPatches(
  document: EditorDocument,
  layerId: string,
  update: MaskStateUpdate,
): { patches: DocumentPatch[]; error?: string } {
  const layer = document.layers[layerId]
  if (!layer) return { patches: [], error: `Layer does not exist: ${layerId}` }
  if (!layer.mask) return { patches: [], error: 'Layer does not have a mask' }
  const entries = Object.entries(update).filter(([, value]) => value !== undefined) as Array<[keyof MaskStateUpdate, boolean | Partial<MaskRefinement>]>
  if (entries.length === 0) return { patches: [], error: 'Mask update is empty' }
  const patches: DocumentPatch[] = []
  for (const [field, value] of entries) {
    if (field !== 'refinement') {
      patches.push({ op: 'replace', path: ['layers', layerId, 'mask', field], value })
      continue
    }
    const current = layer.mask!.refinement ?? { smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 }
    patches.push({
      op: layer.mask!.refinement ? 'replace' as const : 'add' as const,
      path: ['layers', layerId, 'mask', 'refinement'],
      value: { ...current, ...(value as Partial<MaskRefinement>) },
    })
  }
  return {
    patches,
  }
}

export function createSelectionFromMask(
  document: EditorDocument,
  layerId: string,
): { selection?: SelectionState; error?: string } {
  const layer = document.layers[layerId]
  if (!layer) return { error: `Layer does not exist: ${layerId}` }
  const mask = layer.mask
  if (!mask) return { error: 'Layer does not have a mask' }
  if (!mask.assetId) {
    return { error: 'Vector mask must be materialized by the image processor before becoming a selection' }
  }
  const asset = document.assets[mask.assetId]
  if (!asset || asset.kind !== 'image') return { error: 'Mask asset does not exist or is not an image' }
  if (!asset.width || !asset.height) return { error: 'Mask asset dimensions are required' }
  return {
    selection: {
      sourceLayerId: layerId,
      sourceRevision: mask.revision?.sourceRevision,
      definition: {
        kind: 'raster',
        assetId: mask.assetId,
        width: asset.width,
        height: asset.height,
      },
    },
  }
}

/**
 * Converts a materialized raster selection into a layer-mask attachment.
 * Vector and composite selections must be rasterized by the image processor
 * before they can become a pixel mask.
 */
export function createSelectionMaskPatches(
  document: EditorDocument,
  layerId: string,
  selection: SelectionState,
  options: SelectionMaskOptions = {},
): { patches: DocumentPatch[]; maskId?: string; assetId?: string; error?: string } {
  const definition = selection.definition
  if (!definition) return { patches: [], error: 'Selection is empty' }
  if (definition.kind !== 'raster') {
    return { patches: [], error: 'Selection must be rasterized by the image processor before becoming a mask' }
  }
  const asset = document.assets[definition.assetId]
  if (!asset) return { patches: [], error: `Selection asset does not exist: ${definition.assetId}` }
  if (asset.kind !== 'image') return { patches: [], error: 'Selection asset must be an image' }
  if (asset.width !== undefined && asset.width !== definition.width) {
    return { patches: [], error: 'Selection width does not match its asset' }
  }
  if (asset.height !== undefined && asset.height !== definition.height) {
    return { patches: [], error: 'Selection height does not match its asset' }
  }
  return createAttachRasterMaskPatches(document, layerId, {
    asset,
    sourceRevision: selection.sourceRevision ?? '',
    origin: options.origin ?? 'human',
    revisionId: options.revisionId,
    algorithm: options.algorithm ?? 'selection-rasterize',
  })
}

export function createAttachRasterMaskPatches(
  document: EditorDocument,
  layerId: string,
  attachment: RasterMaskAttachment,
): { patches: DocumentPatch[]; maskId?: string; assetId?: string; error?: string } {
  const layer = document.layers[layerId]
  if (!layer) return { patches: [], error: `Layer does not exist: ${layerId}` }
  if (layer.type !== 'image') return { patches: [], error: 'AI raster masks require an image layer' }
  if (layer.mask) return { patches: [], error: 'Layer already has a mask' }
  if (attachment.asset.kind !== 'image') return { patches: [], error: 'Mask asset must be an image' }
  const sourceAsset = document.assets[layer.assetId]
  if (sourceAsset?.checksum && sourceAsset.checksum !== attachment.sourceRevision) {
    return { patches: [], error: 'Mask source revision is stale' }
  }
  if (attachment.asset.width !== undefined && sourceAsset?.width !== undefined && attachment.asset.width !== sourceAsset.width) {
    return { patches: [], error: 'Mask width must match the source image width' }
  }
  if (attachment.asset.height !== undefined && sourceAsset?.height !== undefined && attachment.asset.height !== sourceAsset.height) {
    return { patches: [], error: 'Mask height must match the source image height' }
  }
  const maskId = allocateId(document, `${layerId}-mask`)
  const originalAssetId = allocateId(
    { ...document, assets: { ...document.assets, [attachment.asset.id]: attachment.asset } },
    `${maskId}-original`,
  )
  const revision: MaskRevision = {
    id: attachment.revisionId ?? `${maskId}-revision`,
    origin: attachment.origin ?? 'ai',
    sourceRevision: attachment.sourceRevision,
    algorithm: attachment.algorithm,
  }
  const patches: DocumentPatch[] = []
  if (!document.assets[attachment.asset.id]) {
    patches.push({ op: 'add', path: ['assets', attachment.asset.id], value: attachment.asset })
  }
  patches.push({
    op: 'add',
    path: ['assets', originalAssetId],
    value: { ...attachment.asset, id: originalAssetId },
  })
  patches.push({
    op: 'add',
    path: ['layers', layerId, 'mask'],
    value: {
      id: maskId,
      assetId: attachment.asset.id,
      originalAssetId,
      inverted: false,
      linked: true,
      enabled: true,
      origin: revision.origin,
      revision,
    } satisfies LayerMask,
  })
  return { patches, maskId, assetId: attachment.asset.id }
}

export function createVectorMaskPatches(
  document: EditorDocument,
  targetLayerId: string,
  sourceLayerId: string,
): DocumentPatch[] {
  const target = document.layers[targetLayerId]
  const source = document.layers[sourceLayerId]
  if (!target || !source || targetLayerId === sourceLayerId || target.mask) return []
  if ((source.type !== 'shape' && source.type !== 'text') || target.parentId !== source.parentId) return []
  const maskId = allocateId(document, `${targetLayerId}-mask`)
  return [
    {
      op: 'add',
      path: ['layers', targetLayerId, 'mask'],
      value: {
        id: maskId,
        sourceLayerId,
        inverted: false,
        linked: true,
        enabled: true,
      } satisfies LayerMask,
    },
    {
      op: 'replace',
      path: ['layers', sourceLayerId, 'visible'],
      value: false,
    },
  ]
}

/**
 * Converts a sibling shape/text layer into a non-destructive raster mask for
 * an image layer. The source layer remains in the document (hidden after the
 * conversion) so the operation is reversible and inspectable.
 */
export function createRasterMaskFromLayerPatches(
  document: EditorDocument,
  targetLayerId: string,
  sourceLayerId: string,
): { patches: DocumentPatch[]; error?: string } {
  const target = document.layers[targetLayerId]
  const source = document.layers[sourceLayerId]
  if (!target || !source) return { patches: [], error: 'Mask source or target layer does not exist' }
  if (target.type !== 'image') return { patches: [], error: 'Raster masks require an image target layer' }
  if (source.type !== 'shape' && source.type !== 'text') return { patches: [], error: 'Only shape and text layers can become masks' }
  if (target.id === source.id || target.parentId !== source.parentId) return { patches: [], error: 'Mask source and target must be sibling layers' }
  if (target.mask) return { patches: [], error: 'Target layer already has a mask' }

  const sourceAsset = document.assets[target.assetId]
  if (!sourceAsset) return { patches: [], error: 'Target image asset does not exist' }
  const width = Math.max(1, Math.round(sourceAsset.width ?? target.size.width))
  const height = Math.max(1, Math.round(sourceAsset.height ?? target.size.height))
  const scaleX = width / Math.max(1, target.size.width)
  const scaleY = height / Math.max(1, target.size.height)
  const x = (source.transform.x - target.transform.x) * scaleX
  const y = (source.transform.y - target.transform.y) * scaleY
  const sourceWidth = source.size.width * Math.abs(source.transform.scaleX) * scaleX
  const sourceHeight = source.size.height * Math.abs(source.transform.scaleY) * scaleY
  const rotation = source.transform.rotation || 0
  const pivotX = source.transform.pivot.x * scaleX
  const pivotY = source.transform.pivot.y * scaleY
  const transform = 'translate(' + number(x) + ' ' + number(y) + ') rotate(' + number(rotation) + ' ' + number(pivotX) + ' ' + number(pivotY) + ') scale(' + (source.transform.flipX ? -1 : 1) + ' ' + (source.transform.flipY ? -1 : 1) + ')'
  const shape = source.type === 'shape'
    ? maskShapeSvg(source, sourceWidth, sourceHeight)
    : '<text x=\"0\" y=\"' + number(sourceHeight * 0.8) + '\" font-family=\"' + escapeXml(source.fontFamily) + '\" font-size=\"' + number(source.fontSize * Math.abs(source.transform.scaleY) * scaleY) + '\" fill=\"white\">' + escapeXml(source.text) + '</text>'
  const svg = '<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"' + width + '\" height=\"' + height + '\" viewBox=\"0 0 ' + width + ' ' + height + '\"><rect width=\"100%\" height=\"100%\" fill=\"black\"/><g transform=\"' + transform + '\">' + shape + '</g></svg>'
  const assetId = allocateId(document, targetLayerId + '-mask-asset')
  const result = createAttachRasterMaskPatches(document, targetLayerId, {
    asset: {
      id: assetId,
      kind: 'image',
      mimeType: 'image/svg+xml',
      source: { kind: 'data', data: 'data:image/svg+xml,' + encodeURIComponent(svg) },
      width,
      height,
    },
    sourceRevision: sourceAsset.checksum ?? '',
    origin: 'human',
    algorithm: 'vector-layer-rasterize',
  })
  if (result.patches.length === 0) return { patches: [], error: result.error }
  return {
    patches: [
      ...result.patches,
      { op: 'replace', path: ['layers', sourceLayerId, 'visible'], value: false },
    ],
  }
}

function maskShapeSvg(layer: Extract<EditorLayer, { type: 'shape' }>, width: number, height: number): string {
  const strokeWidth = (layer.strokeWidth ?? 0) * Math.max(width / Math.max(1, layer.size.width), height / Math.max(1, layer.size.height))
  const stroke = strokeWidth > 0 ? ' stroke=\"white\" stroke-width=\"' + number(strokeWidth) + '\"' : ''
  if (layer.shape === 'ellipse') return '<ellipse cx=\"' + number(width / 2) + '\" cy=\"' + number(height / 2) + '\" rx=\"' + number(width / 2) + '\" ry=\"' + number(height / 2) + '\" fill=\"white\"' + stroke + '/>'
  if (layer.shape === 'polygon' && layer.points?.length) {
    const points = layer.points.map((point) => number(point.x * width / Math.max(1, layer.size.width)) + ',' + number(point.y * height / Math.max(1, layer.size.height))).join(' ')
    return '<polygon points=\"' + points + '\" fill=\"white\"' + stroke + '/>'
  }
  if (layer.shape === 'path' && layer.pathData) return '<path d=\"' + escapeXml(layer.pathData) + '\" fill=\"white\"' + stroke + '/>'
  return '<rect width=\"' + number(width) + '\" height=\"' + number(height) + '\" rx=\"' + number((layer.radius ?? 0) * Math.min(width / Math.max(1, layer.size.width), height / Math.max(1, layer.size.height))) + '\" fill=\"white\"' + stroke + '/>'
}

function number(value: number): string {
  return Number.isFinite(value) ? Number(value.toFixed(3)).toString() : '0'
}

function escapeXml(value: string): string {
  return value.replace(/[&<>\"']/g, (character) => {
    if (character === '&') return '&amp;'
    if (character === '<') return '&lt;'
    if (character === '>') return '&gt;'
    if (character === '\"') return '&quot;'
    return '&apos;'
  })
}

/**
 * 新建遮罩的默认内容：一张**纯白 SVG**（而不是 PNG）。这是**有意决定**，不是疏忽（PROC-03）：
 *
 *  - 体积：960×640 实测 `data URL` **239 字符**。同步纯函数若要产出真 PNG，在浏览器里
 *    只能用未压缩（stored）deflate —— 同一个遮罩会变成 **820,226 字符**（≈3,400×，真 deflate 需异步
 *    `CompressionStream`，会破坏本层“同步纯函数”的 API 形状）。
 *  - 代价有界且已在处理器边界付清：`src/processor/raster-input.ts#rasterBytes` 是送进 Rust 前的
 *    **唯一**归一化入口，SVG 载荷实测 **5–18 ms** 栅格化（占单次处理器操作 110–467 ms 的 2–5%），
 *    且同一份未变内容有归一化结果缓存（PROC-03）。PNG 载荷则走 8 字节签名零拷贝短路。
 *  - 一致性：文档模型本来就允许 `image/svg+xml` 资产（`createTestMaskDataUrl`、
 *    `createRasterMaskFromLayerPatches`、legacy SVG 导入），遮罩与非遮罩资产保持同构。
 *
 * 因此遮罩资产在首次写回前是 SVG，处理器写回后才成为 PNG（`data-mask-asset-mime` 可观测）。
 * 若将来要改成 PNG，必须同时把 3 个 SVG 产出点一起处理并重新锚定
 * `tests/e2e/processor-svg-input.spec.ts` 的 SVG 端到端覆盖（它的锚点是 `createTestMaskDataUrl`）。
 * 钉住本事实的测试见 `tests/core/document/mask-types.test.ts` 与 `tests/e2e/mask-add-entry.spec.ts`。
 */
function createDefaultMaskDataUrl(width: number, height: number): string {
  const safeWidth = Math.max(1, Math.round(width))
  const safeHeight = Math.max(1, Math.round(height))
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}">\n    <rect width="100%" height="100%" fill="white"/>\n  </svg>`)}`
}

export function createAddRasterMaskPatches(
  document: EditorDocument,
  layerId: string,
): { patches: DocumentPatch[]; maskId?: string; assetId?: string } {
  const layer = document.layers[layerId]
  if (!layer || layer.mask) return { patches: [] }
  const maskId = allocateId(document, `${layerId}-mask`)
  const assetId = allocateId(document, `${maskId}-asset`)
  const sourceAsset = layer?.type === 'image' ? document.assets[layer.assetId] : undefined
  const width = sourceAsset?.width ?? layer?.size.width ?? 1
  const height = sourceAsset?.height ?? layer?.size.height ?? 1
  const maskData = createDefaultMaskDataUrl(width, height)
  const originalAssetId = allocateId(
    { ...document, assets: { ...document.assets, [assetId]: { id: assetId, kind: 'image', mimeType: 'image/svg+xml', source: { kind: 'data', data: maskData }, width, height } } },
    `${maskId}-original`,
  )
  const asset = {
    id: assetId,
    kind: 'image' as const,
    mimeType: 'image/svg+xml',
    source: { kind: 'data' as const, data: maskData },
    width,
    height,
  }
  return {
    maskId,
    assetId,
    patches: [
      {
        op: 'add',
        path: ['assets', assetId],
        value: asset,
      },
      {
        op: 'add',
        path: ['assets', originalAssetId],
        value: { ...asset, id: originalAssetId },
      },
      {
        op: 'add',
        path: ['layers', layerId, 'mask'],
        value: { id: maskId, assetId, originalAssetId, inverted: false, linked: true, enabled: true } satisfies LayerMask,
      },
    ],
  }
}

export function createRemoveRasterMaskPatches(
  document: EditorDocument,
  layerId: string,
): DocumentPatch[] {
  const layer = document.layers[layerId]
  if (!layer?.mask) return []
  const { assetId, originalAssetId, sourceLayerId } = layer.mask
  const patches: DocumentPatch[] = [{ op: 'remove', path: ['layers', layerId, 'mask'] }]
  // 遮罩可能用**同一个**资产填两个字段（`originalAssetId === assetId`，playground fixture 就是
  // 这样），而一个资产也可能被别的图层通过任一字段引用。这里把候选去重、并用同一条引用规则
  // 判定，既不会把同一路径排两次（第二条补丁会抛 `Cannot remove missing path`），
  // 也不会删掉仍在使用的资产。
  const referencedByAnotherLayer = (id: string) => Object.values(document.layers).some((item) =>
    item.id !== layerId && (item.mask?.assetId === id || item.mask?.originalAssetId === id))
  const removableAssets = [...new Set([assetId, originalAssetId].filter((id): id is string => Boolean(id)))]
  for (const id of removableAssets) {
    if (!referencedByAnotherLayer(id)) patches.push({ op: 'remove', path: ['assets', id] })
  }
  if (sourceLayerId && document.layers[sourceLayerId]) {
    patches.push({
      op: 'replace',
      path: ['layers', sourceLayerId, 'visible'],
      value: true,
    })
  }
  return patches
}

function allocateId(document: EditorDocument, base: string): string {
  let id = base
  let suffix = 2
  while (document.assets[id] || document.layers[id]) id = `${base}-${suffix++}`
  return id
}

export interface ClippingMask {
  enabled: boolean
  baseLayerId?: string
}

export type { AdjustmentDefinition, AdjustmentKind } from './adjustment-types.js'
import type { AdjustmentDefinition } from './adjustment-types.js'

export function validateMask(mask: LayerMask): string[] {
  const errors: string[] = []
  if (!mask.id) errors.push('Mask id is required')
  if (!mask.assetId && !mask.sourceLayerId) errors.push('Mask source is required')
  if (mask.refinement) {
    if (!Number.isFinite(mask.refinement.smooth) || mask.refinement.smooth < 0 || mask.refinement.smooth > 100) errors.push('Mask smooth must be between 0 and 100')
    if (!Number.isFinite(mask.refinement.feather) || mask.refinement.feather < 0 || mask.refinement.feather > 100) errors.push('Mask feather must be between 0 and 100')
    if (!Number.isFinite(mask.refinement.contrast) || mask.refinement.contrast < -100 || mask.refinement.contrast > 100) errors.push('Mask contrast must be between -100 and 100')
    if (!Number.isFinite(mask.refinement.shiftEdge) || mask.refinement.shiftEdge < -100 || mask.refinement.shiftEdge > 100) errors.push('Mask shift edge must be between -100 and 100')
  }
  return errors
}

export function validateAdjustment(adjustment: AdjustmentDefinition): string[] {
  const errors: string[] = []
  if (!Number.isFinite(adjustment.amount) || adjustment.amount < -1 || adjustment.amount > 1) {
    errors.push('Adjustment amount must be between -1 and 1')
  }
  return errors
}
