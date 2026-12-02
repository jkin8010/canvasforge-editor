/**
 * CLIP-RASTER-01：离屏 Canvas 裁剪栅格（content × own mask × base effective alpha）。
 *
 * 内容/base 都复用文档 compositor（`composeDocumentImage`）在透明画布上的渲染结果，
 * 保证与导出同一套几何、字体、mask、group/opacity 语义；这里只做 alpha 相乘与缓存。
 */
import type { EditorDocument, EditorLayer } from '../../core/index.js'
import { createBrowserAssetResolver } from '../export/export-document.js'
import {
  composeDocumentImage,
  prepareWandCompositionAssets,
  type RgbaImage,
  type WandAssetResolver,
} from '../selection/selection-wand.js'
import { resolveClippingBase } from '../../core/layers/clipping.js'

export const CLIPPING_RASTER_MAX_PIXELS = 16 * 1024 * 1024
export const CLIPPING_RASTER_MAX_DIMENSION = 4096
export const CLIPPING_RASTER_CACHE_ENTRIES = 24
/** 自动降采样的硬下限：再低就无法保持可辨识的 alpha 几何 ⇒ 明确诊断报错。 */
export const CLIPPING_RASTER_MIN_SCALE = 1 / 64

/**
 * 资产内容 hash（FNV-1a 32-bit）：缓存 key 不能只看结构签名（data URL 长度相同但内容不同
 * 会漏失效）。hash 以 **source 对象身份**记忆化 —— 文档补丁替换资产对象时身份变化，
 * 因此不会重复哈希大 data URL，也不会因为内容变更而不失效。
 */
const contentHashCache = new WeakMap<object, string>()
export function assetContentHash(asset: { readonly source: unknown } | null | undefined): string {
  if (!asset) return ''
  const source = asset.source as object | null
  if (!source) return ''
  const cached = contentHashCache.get(source)
  if (cached !== undefined) return cached
  const record = source as { kind?: string; data?: string; key?: string; url?: string }
  const text = `${record.kind ?? ''}:${record.data ?? ''}|${record.key ?? ''}|${record.url ?? ''}`
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  const result = hash.toString(16).padStart(8, '0')
  contentHashCache.set(source, result)
  return result
}

export interface ClippingRasterResolution {
  /** 实际渲染缩放（≤ 请求缩放；超过上限时自动降采样）。 */
  readonly scale: number
  readonly width: number
  readonly height: number
  readonly downsampled: boolean
}

/**
 * 计算裁剪栅格的实际渲染分辨率：请求缩放先限制在 [0.25, 2]；若结果超过
 * `maxDimension` / `maxPixels`，按比例**自动降采样**（几何/alpha 比例不变），
 * 直至满足上限或触到 `CLIPPING_RASTER_MIN_SCALE`（此时返回 undefined ⇒ 诊断报错）。
 */
export function resolveClippingRasterResolution(
  document: EditorDocument,
  requestedScale: number,
  maxPixels = CLIPPING_RASTER_MAX_PIXELS,
  maxDimension = CLIPPING_RASTER_MAX_DIMENSION,
): ClippingRasterResolution | undefined {
  const canvasWidth = document.canvas.width
  const canvasHeight = document.canvas.height
  if (!Number.isFinite(canvasWidth) || !Number.isFinite(canvasHeight) || canvasWidth < 1 || canvasHeight < 1) return undefined
  const requested = Math.max(0.25, Math.min(2, Number.isFinite(requestedScale) ? requestedScale : 1))
  const limitScale = Math.min(
    1,
    maxDimension / canvasWidth,
    maxDimension / canvasHeight,
    Math.sqrt(maxPixels / (canvasWidth * canvasHeight)),
  )
  const scale = Math.min(requested, limitScale)
  if (!Number.isFinite(scale) || scale < CLIPPING_RASTER_MIN_SCALE) return undefined
  const width = Math.max(1, Math.round(canvasWidth * scale))
  const height = Math.max(1, Math.round(canvasHeight * scale))
  if (width > maxDimension || height > maxDimension || width * height > maxPixels) return undefined
  return { scale, width, height, downsampled: scale < requested - 1e-9 }
}

export type ClippingRasterError = 'CLIPPING_RASTER_TOO_LARGE' | 'CLIPPING_RASTER_RENDER_FAILED' | 'CLIPPING_RASTER_MISSING_RESOURCE'

export interface ClippingRasterTexture {
  readonly ok: true
  readonly layerId: string
  readonly baseLayerId: string
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly cacheKey: string
  readonly cached: boolean
}

export interface ClippingRasterPart {
  readonly ok: true
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly cacheKey: string
  readonly cached: boolean
}

export interface ClippingRasterFailure {
  readonly ok: false
  readonly error: ClippingRasterError
}

export type ClippingRasterResult = ClippingRasterTexture | ClippingRasterFailure

export interface ClippingRasterOptions {
  readonly scale?: number
  readonly maxPixels?: number
  readonly maxDimension?: number
  readonly resolver?: WandAssetResolver
  readonly cache?: ClippingRasterCache
}

/** 结构化签名：覆盖 layer 树/顺序/visibility/opacity/mask/clipping、canvas 与资产 revision。 */
export function clippingRasterCacheKey(document: EditorDocument, layerId: string, baseLayerId: string, scale: number): string {
  const assets = Object.values(document.assets).map((asset) => ({
    id: asset.id,
    width: asset.width,
    height: asset.height,
    mimeType: asset.mimeType,
    checksum: asset.checksum,
    sourceKind: asset.source.kind,
    sourceKey: asset.source.kind === 'local' ? asset.source.key : undefined,
    sourceLength: asset.source.kind === 'data' ? asset.source.data.length : undefined,
    sourceUrl: asset.source.kind === 'external' ? asset.source.url : undefined,
    contentHash: assetContentHash(asset),
  }))
  return JSON.stringify({
    layerId,
    baseLayerId,
    scale,
    canvas: document.canvas,
    root: document.rootLayerIds,
    layers: document.layers,
    assets,
    metadataRevision: document.metadata?.revision,
  })
}

/**
 * 祖先链（父组）快照。
 *
 * CLIP-EDGE-02：overlay 是**文档空间**烘焙的，父组的 scale/rotation 通过文档矩阵参与烘焙；
 * 因此父组变换变化必须让内容/base 纹理同时失效 —— 只签 layer 自身会命中旧纹理 ⇒ 画面滞后于文档。
 */
function ancestorSignature(document: EditorDocument, layerId: string): EditorLayer[] {
  const ancestors: EditorLayer[] = []
  let current = document.layers[layerId]?.parentId
  while (current) {
    const parent = document.layers[current]
    if (!parent) break
    ancestors.push(parent)
    current = parent.parentId
  }
  return ancestors
}

// Content part key：clipped 内容层/子树/祖先链/资产/scale；不含 base。
export function clippingContentCacheKey(document: EditorDocument, layerId: string, scale: number): string {
  const layer = document.layers[layerId]
  const children = layer?.type === 'group' ? layer.childIds : []
  const relevant = { layerId, scale, canvas: document.canvas, root: document.rootLayerIds, layer: layer ?? null, children: children.map((id) => document.layers[id] ?? null), ancestors: ancestorSignature(document, layerId), assets: assetSignature(document) }
  return JSON.stringify(relevant)
}

/** Base alpha part key：base 子树/裁剪链/资产/scale；不含 clipped 内容。 */
export function clippingBaseAlphaCacheKey(document: EditorDocument, baseLayerId: string, scale: number): string {
  const base = document.layers[baseLayerId]
  const subtree: EditorLayer[] = []
  const collect = (id: string): void => {
    const layer = document.layers[id]
    if (!layer) return
    subtree.push(layer)
    if (layer.type === 'group') for (const child of layer.childIds) collect(child)
  }
  collect(baseLayerId)
  return JSON.stringify({ baseLayerId, scale, canvas: document.canvas, base, subtree, ancestors: ancestorSignature(document, baseLayerId), assets: assetSignature(document) })
}

function assetSignature(document: EditorDocument): unknown[] {
  return Object.values(document.assets).map((asset) => ({
    id: asset.id, width: asset.width, height: asset.height, mimeType: asset.mimeType,
    checksum: asset.checksum, sourceKind: asset.source.kind,
    sourceKey: asset.source.kind === 'local' ? asset.source.key : undefined,
    sourceLength: asset.source.kind === 'data' ? asset.source.data.length : undefined,
    sourceUrl: asset.source.kind === 'external' ? asset.source.url : undefined,
    // CLIP-EDGE-02：二进制内容 hash —— 仅长度相同但内容不同的资产也能正确失效。
    contentHash: assetContentHash(asset),
  }))
}

export class ClippingRasterCache {
  private readonly entries = new Map<string, { readonly texture: ClippingRasterTexture; readonly pixels: number }>()
  private pixels = 0
  private hits = 0
  private misses = 0
  constructor(
    private readonly maxEntries = CLIPPING_RASTER_CACHE_ENTRIES,
    private readonly maxPixels = 64 * 1024 * 1024,
  ) {}

  get(key: string): ClippingRasterTexture | undefined {
    const entry = this.entries.get(key)
    if (!entry) { this.misses += 1; return undefined }
    this.entries.delete(key)
    this.entries.set(key, entry)
    this.hits += 1
    return { ...entry.texture, cached: true }
  }

  set(key: string, texture: ClippingRasterTexture, pixels: number): void {
    const previous = this.entries.get(key)
    if (previous) this.pixels -= previous.pixels
    this.entries.set(key, { texture, pixels })
    this.pixels += pixels
    while (this.entries.size > this.maxEntries || this.pixels > this.maxPixels) {
      const oldest = this.entries.keys().next().value as string | undefined
      if (oldest === undefined) break
      const removed = this.entries.get(oldest)
      this.entries.delete(oldest)
      if (removed) this.pixels -= removed.pixels
    }
  }

  clear(): void { this.entries.clear(); this.pixels = 0 }
  get size(): number { return this.entries.size }
  get pixelSize(): number { return this.pixels }
  get stats(): { hits: number; misses: number; size: number; pixels: number } {
    return { hits: this.hits, misses: this.misses, size: this.entries.size, pixels: this.pixels }
  }
}

const defaultContentTextureCache = new ClippingRasterCache()
const defaultBaseTextureCache = new ClippingRasterCache()
const defaultCompositeCache = new ClippingRasterCache()

export function clearClippingRasterCaches(): void {
  defaultContentTextureCache.clear()
  defaultBaseTextureCache.clear()
  defaultCompositeCache.clear()
}

function layerChain(document: EditorDocument, layerId: string): Set<string> {
  const ids = new Set<string>()
  let current: EditorLayer | undefined = document.layers[layerId]
  while (current) {
    ids.add(current.id)
    current = current.parentId ? document.layers[current.parentId] : undefined
  }
  return ids
}

function addSubtree(document: EditorDocument, layerId: string, visible: Set<string>): void {
  const layer = document.layers[layerId]
  if (!layer) return
  visible.add(layer.id)
  if (layer.type === 'group') for (const child of layer.childIds) addSubtree(document, child, visible)
}

/** 只让目标链（+裁剪 base 链 / 组子树）可见的临时文档；背景透明。 */
function isolatedDocument(document: EditorDocument, targetId: string, options: { readonly keepClipping: boolean; readonly subtree: boolean }): EditorDocument {
  const visible = layerChain(document, targetId)
  if (options.subtree) addSubtree(document, targetId, visible)
  if (options.keepClipping) {
    let cursor = document.layers[targetId]
    while (cursor?.clipping?.enabled) {
      const baseId = cursor.clipping.baseLayerId
      if (!baseId || !document.layers[baseId]) break
      for (const id of layerChain(document, baseId)) visible.add(id)
      addSubtree(document, baseId, visible)
      cursor = document.layers[baseId]
    }
  }
  const layers: Record<string, EditorLayer> = {}
  for (const [id, layer] of Object.entries(document.layers)) {
    if (!visible.has(id)) { layers[id] = { ...layer, visible: false }; continue }
    if (id === targetId && !options.keepClipping) {
      const { clipping: _clipping, ...withoutClipping } = layer
      layers[id] = withoutClipping as EditorLayer
    } else {
      layers[id] = layer
    }
  }
  return {
    ...document,
    canvas: { ...document.canvas, background: { kind: 'solid', color: 'transparent' } },
    layers,
  }
}

async function renderIsolated(document: EditorDocument, targetId: string, options: { keepClipping: boolean; subtree: boolean; resolver: WandAssetResolver; scale: number }): Promise<RgbaImage | undefined> {
  const isolated = isolatedDocument(document, targetId, options)
  const prepared = await prepareWandCompositionAssets(isolated, options.resolver)
  const composed = await composeDocumentImage({
    document: isolated,
    images: prepared.images,
    maskImages: prepared.maskImages,
    layerImages: prepared.layerImages,
    background: 'transparent',
    yieldControl: async () => {},
  })
  return composed.image
}

/** alpha 相乘，RGB 不变（straight alpha）。 */
export function multiplyClippingAlpha(content: RgbaImage, base: RgbaImage): RgbaImage {
  const width = Math.min(content.width, base.width)
  const height = Math.min(content.height, base.height)
  const output: RgbaImage = { width: content.width, height: content.height, data: new Uint8ClampedArray(content.data) }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const contentIndex = (y * content.width + x) * 4
      const baseIndex = (y * base.width + x) * 4
      output.data[contentIndex + 3] = Math.round(content.data[contentIndex + 3]! * base.data[baseIndex + 3]! / 255)
    }
  }
  return output
}

async function encodeCanvas(image: RgbaImage): Promise<string | undefined> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    if (!context) return undefined
    context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  }
  if (typeof globalThis.document === 'undefined') return undefined
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')
  if (!context) return undefined
  context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  return canvas.toDataURL('image/png')
}

/**
 * 渲染 clipped layer 的实时纹理（文档空间，1x/可选 supersample）。
 * content = clipped 内容（含自身 mask/opacity）；base = base 最终 alpha；
 * 结果 alpha = contentAlpha × baseAlpha，RGB 保持 content。
 */
function partFromCache(cache: ClippingRasterCache, key: string, width: number, height: number): ClippingRasterPart | undefined {
  const cached = cache.get(key)
  return cached ? { ok: true, dataUrl: cached.dataUrl, width, height, cacheKey: key, cached: true } : undefined
}

/** 只渲染 clipped 内容（含自身 mask/opacity），文档空间，不含 base alpha。 */
export async function renderClippedContentTexture(document: EditorDocument, layerId: string, options: ClippingRasterOptions = {}): Promise<ClippingRasterPart | { ok: false; error: ClippingRasterError }> {
  const layer = document.layers[layerId]
  if (!layer) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  const resolution = resolveClippingRasterResolution(document, options.scale ?? 1, options.maxPixels ?? CLIPPING_RASTER_MAX_PIXELS, options.maxDimension ?? CLIPPING_RASTER_MAX_DIMENSION)
  if (!resolution) return { ok: false, error: 'CLIPPING_RASTER_TOO_LARGE' }
  const { scale, width, height } = resolution
  const cache = options.cache ?? defaultContentTextureCache
  const key = clippingContentCacheKey(document, layerId, scale)
  const cached = partFromCache(cache, key, width, height)
  if (cached) return cached
  const resolver = options.resolver ?? createBrowserAssetResolver(document)
  try {
    const content = await renderIsolated(document, layerId, { keepClipping: false, subtree: layer.type === 'group', resolver, scale })
    if (!content) return { ok: false, error: 'CLIPPING_RASTER_MISSING_RESOURCE' }
    const dataUrl = await encodeCanvas(content)
    if (!dataUrl) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
    const part: ClippingRasterPart = { ok: true, dataUrl, width, height, cacheKey: key, cached: false }
    cache.set(key, { ok: true, layerId, baseLayerId: '', dataUrl: part.dataUrl, width: part.width, height: part.height, cacheKey: part.cacheKey, cached: false }, width * height)
    return part
  } catch {
    return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  }
}

/** 只渲染 base 最终 alpha（文档空间，含 mask/opacity/组子树/裁剪链）。 */
export async function renderBaseAlphaTexture(document: EditorDocument, baseLayerId: string, options: ClippingRasterOptions = {}): Promise<ClippingRasterPart | { ok: false; error: ClippingRasterError }> {
  const base = document.layers[baseLayerId]
  if (!base) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  const resolution = resolveClippingRasterResolution(document, options.scale ?? 1, options.maxPixels ?? CLIPPING_RASTER_MAX_PIXELS, options.maxDimension ?? CLIPPING_RASTER_MAX_DIMENSION)
  if (!resolution) return { ok: false, error: 'CLIPPING_RASTER_TOO_LARGE' }
  const { scale, width, height } = resolution
  const cache = options.cache ?? defaultBaseTextureCache
  const key = clippingBaseAlphaCacheKey(document, baseLayerId, scale)
  const cached = partFromCache(cache, key, width, height)
  if (cached) return cached
  const resolver = options.resolver ?? createBrowserAssetResolver(document)
  try {
    const baseImage = await renderIsolated(document, baseLayerId, { keepClipping: true, subtree: base.type === 'group', resolver, scale })
    if (!baseImage) return { ok: false, error: 'CLIPPING_RASTER_MISSING_RESOURCE' }
    const alphaOnly: RgbaImage = { width: baseImage.width, height: baseImage.height, data: new Uint8ClampedArray(baseImage.data) }
    for (let index = 0; index < alphaOnly.data.length; index += 4) {
      alphaOnly.data[index] = 255
      alphaOnly.data[index + 1] = 255
      alphaOnly.data[index + 2] = 255
      alphaOnly.data[index + 3] = baseImage.data[index + 3]!
    }
    const dataUrl = await encodeCanvas(alphaOnly)
    if (!dataUrl) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
    const part: ClippingRasterPart = { ok: true, dataUrl, width, height, cacheKey: key, cached: false }
    cache.set(key, { ok: true, layerId: baseLayerId, baseLayerId, dataUrl: part.dataUrl, width: part.width, height: part.height, cacheKey: part.cacheKey, cached: false }, width * height)
    return part
  } catch {
    return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  }
}

function loadDataUrlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new globalThis.Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('clipping texture load failed'))
    image.src = url
  })
}

/** 把 content 与 base alpha 在文档空间合成（alpha 相乘，RGB 保持 content）。 */
export async function composeClippingTextures(content: ClippingRasterPart, base: ClippingRasterPart): Promise<ClippingRasterPart> {
  if (typeof globalThis.document === 'undefined' && typeof OffscreenCanvas === 'undefined') throw new Error('CLIPPING_RASTER_CANVAS_UNAVAILABLE')
  const width = Math.min(content.width, base.width)
  const height = Math.min(content.height, base.height)
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : globalThis.document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!context) throw new Error('CLIPPING_RASTER_CANVAS_UNAVAILABLE')
  const contentImage = await loadDataUrlImage(content.dataUrl)
  const baseImage = await loadDataUrlImage(base.dataUrl)
  context.drawImage(contentImage, 0, 0, width, height)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(baseImage, 0, 0, width, height)
  const dataUrl = canvas instanceof OffscreenCanvas ? await (async () => {
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  })() : (canvas as HTMLCanvasElement).toDataURL('image/png')
  return { ok: true, dataUrl, width, height, cacheKey: `${content.cacheKey}|${base.cacheKey}`, cached: false }
}

export async function renderClippedLayerTexture(
  document: EditorDocument,
  layerId: string,
  options: ClippingRasterOptions = {},
): Promise<ClippingRasterResult> {
  const layer = document.layers[layerId]
  if (!layer) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  const resolution = resolveClippingBase(document, layerId)
  if (!resolution.enabled || !resolution.baseLayerId) return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  const baseLayerId = resolution.baseLayerId
  const rasterResolution = resolveClippingRasterResolution(document, options.scale ?? 1, options.maxPixels ?? CLIPPING_RASTER_MAX_PIXELS, options.maxDimension ?? CLIPPING_RASTER_MAX_DIMENSION)
  if (!rasterResolution) return { ok: false, error: 'CLIPPING_RASTER_TOO_LARGE' }
  const { scale, width, height } = rasterResolution
  const compositeKey = `${clippingContentCacheKey(document, layerId, scale)}|${clippingBaseAlphaCacheKey(document, baseLayerId, scale)}`
  const cache = options.cache ?? defaultCompositeCache
  const cached = cache.get(compositeKey)
  if (cached) return cached
  try {
    const content = await renderClippedContentTexture(document, layerId, options)
    if (content.ok !== true) return content
    const base = await renderBaseAlphaTexture(document, baseLayerId, options)
    if (base.ok !== true) return base
    const composed = await composeClippingTextures(content, base)
    const texture: ClippingRasterTexture = {
      ok: true, layerId, baseLayerId, dataUrl: composed.dataUrl, width: composed.width, height: composed.height,
      cacheKey: compositeKey, cached: false,
    }
    cache.set(compositeKey, texture, width * height)
    return texture
  } catch {
    return { ok: false, error: 'CLIPPING_RASTER_RENDER_FAILED' }
  }
}
