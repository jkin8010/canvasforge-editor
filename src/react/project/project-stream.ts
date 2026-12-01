import type { EditorDocument } from '../../core/index.js'
import type { LocalAssetEntry, LocalAssetStore } from '../assets/local-asset-store.js'
export interface StreamingPackBridge {
  beginPack(request: unknown): Promise<{ readonly sessionId: number }>
  addPackAsset(sessionId: number, path: string, bytes: Uint8Array): Promise<void>
  addPackEntry(sessionId: number, path: string, kind: string, bytes: Uint8Array): Promise<void>
  finishPack(sessionId: number): Promise<Uint8Array>
  cancelPack(sessionId: number): Promise<void>
  /** CANVASFORGE-OPFS-01：可选 drain ABI；缺失时调用方回退 Blob 保存。 */
  drainPack?(sessionId: number): Promise<Uint8Array>
  finishPackDrained?(sessionId: number): Promise<Uint8Array>
}

export interface OpfsProjectWriter {
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}

export interface PackToOpfsResult {
  readonly byteSize: number
  readonly entryCount: number
}

export class OpfsStreamUnsupportedError extends Error {
  readonly code = 'OPFS_UNSUPPORTED'
  constructor(message = 'streaming pack drain ABI is unavailable') { super(message); this.name = 'OpfsStreamUnsupportedError' }
}
import { CANVASFORGE_CONTAINER_VERSION, CANVASFORGE_DOCUMENT_SCHEMA_VERSION, type CanvasforgePackAsset } from '../../core/project-io/types.js'
import {
  DEFAULT_GENERATOR,
  arrayBufferToBase64,
  base64ToBytes,
  normalizeProjectMetadata,
  containerAssetKind,
  extensionForMime,
  maskAssetIds,
  safeSegment,
  type ProjectExtras,
} from './project-document.js'

/** CANVASFORGE-STREAM-01：流式保存计划（纯函数；资产只记录引用，不读字节）。 */
export interface PackPlanAsset {
  readonly id: string
  readonly kind: string
  readonly path: string
  readonly mimeType: string
  readonly width?: number
  readonly height?: number
  readonly sampleType?: string
  readonly alphaMode?: string
  readonly source: { readonly kind: 'local'; readonly key: string } | { readonly kind: 'data'; readonly dataUrl: string } | { readonly kind: 'external'; readonly url: string } | { readonly kind: 'host'; readonly id: string }
}

export interface PackPlanMetadataEntry {
  readonly path: string
  readonly bytes: Uint8Array
  readonly mimeType: string
}

export interface ProjectPackPlan {
  readonly manifest: Readonly<Record<string, unknown>>
  readonly document: Readonly<Record<string, unknown>>
  readonly previewBytes?: Uint8Array
  readonly assets: readonly PackPlanAsset[]
  readonly metadataEntries: readonly PackPlanMetadataEntry[]
}

export function createPackPlan(
  document: EditorDocument,
  extras: ProjectExtras | undefined,
  previewBytes: Uint8Array | undefined,
  now: Date = new Date(),
): ProjectPackPlan {
  const isoNow = now.toISOString()
  const maskIds = maskAssetIds(document)
  const assets: PackPlanAsset[] = []
  const seenPaths = new Set<string>()
  for (const asset of Object.values(document.assets)) {
    const kind = maskIds.has(asset.id) ? 'mask' : containerAssetKind(document, asset.id)
    const safeId = safeSegment(asset.id)
    let path = `assets/${kind}/${safeId}.${extensionForMime(asset.mimeType)}`
    let suffix = 1
    while (seenPaths.has(path)) {
      path = `assets/${kind}/${safeId}-${suffix}.${extensionForMime(asset.mimeType)}`
      suffix += 1
    }
    seenPaths.add(path)
    assets.push({
      id: asset.id,
      kind,
      path,
      mimeType: asset.mimeType,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      ...(asset.kind === 'image' ? { sampleType: 'u8', alphaMode: 'straight' } : {}),
      source: asset.source.kind === 'local' ? { kind: 'local', key: asset.source.key } : asset.source.kind === 'data' ? { kind: 'data', dataUrl: asset.source.data } : asset.source.kind === 'external' ? { kind: 'external', url: asset.source.url } : { kind: 'host', id: asset.source.id },
    })
  }

  const normalizedMetadata = normalizeProjectMetadata(extras?.metadata)
  if (!normalizedMetadata.ok) throw new Error(`${normalizedMetadata.code}:${normalizedMetadata.message}`)
  const declaredMetadata = extras?.manifest?.metadata as Record<string, unknown> | undefined
  if (declaredMetadata && typeof declaredMetadata === 'object' && !Array.isArray(declaredMetadata)) {
    const missing = Object.keys(declaredMetadata).filter((path) => !(path in normalizedMetadata.normalized.references))
    if (missing.length > 0) throw new Error(`MISSING_METADATA:${missing.join(', ')}`)
  }
  const metadataEntries: PackPlanMetadataEntry[] = normalizedMetadata.normalized.entries.map((entry) => ({
    path: entry.path,
    bytes: base64ToBytes(entry.payload.bytesBase64),
    mimeType: entry.payload.mimeType || 'application/octet-stream',
  }))

  const manifest = { ...(extras?.manifest ?? {}) } as Record<string, unknown>
  delete manifest.assets
  delete manifest.pluginData
  delete manifest.metadata
  delete manifest.preview
  delete manifest.thumbnail
  delete manifest.previewSourceRevision
  manifest.format = 'canvasforge'
  manifest.containerVersion = CANVASFORGE_CONTAINER_VERSION
  manifest.documentSchemaVersion = CANVASFORGE_DOCUMENT_SCHEMA_VERSION
  manifest.document = 'document.json'
  manifest.createdAt = extras?.createdAt ?? (typeof manifest.createdAt === 'string' ? manifest.createdAt : isoNow)
  manifest.updatedAt = isoNow
  manifest.generator = DEFAULT_GENERATOR
  const revision = (document.metadata as { revision?: unknown } | undefined)?.revision
  if (typeof revision === 'number' && Number.isInteger(revision) && Number.isFinite(revision)) manifest.previewSourceRevision = revision
  manifest.extensions = extras?.extensions ?? (manifest.extensions as Record<string, unknown> | undefined) ?? {}
  if (metadataEntries.length > 0) manifest.metadata = { ...(declaredMetadata ?? {}), ...normalizedMetadata.normalized.references }
  else delete manifest.metadata
  if (previewBytes) manifest.preview = 'preview.png'
  const documentJson = { ...document, documentSchemaVersion: CANVASFORGE_DOCUMENT_SCHEMA_VERSION } as Record<string, unknown>
  return { manifest, document: documentJson, ...(previewBytes ? { previewBytes } : {}), assets, metadataEntries }
}

export interface StreamingPackResult {
  readonly bytes: Uint8Array
  readonly byteSize: number
  readonly entryCount: number
  readonly checksum: string
}

export interface PackStreamingOptions {
  readonly store: LocalAssetStore
  readonly bridge: StreamingPackBridge
}

/** 逐资产从 store 读 ArrayBuffer → WASM add_asset；finish 返回容器二进制。 */
async function prepareStreamingPack(plan: ProjectPackPlan, store: LocalAssetStore): Promise<{
  beginRequest: Record<string, unknown>
  dataBytes: Map<string, Uint8Array>
  entryCount: number
}> {
  const listed = await store.listEntries()
  if (!listed.ok) throw new Error(listed.error.code)
  const byKey = new Map<string, LocalAssetEntry>(listed.entries.map((entry) => [entry.key, entry]))
  const dataBytes = new Map<string, Uint8Array>()
  const manifestAssets: CanvasforgePackAsset[] = []
  for (const asset of plan.assets) {
    let byteSize: number
    let checksum: string
    let mimeType = asset.mimeType
    if (asset.source.kind === 'local') {
      const entry = byKey.get(asset.source.key)
      if (!entry) throw new Error(`MISSING_ASSET:${asset.id}`)
      if (!entry.checksum) throw new Error(`MISSING_ASSET:${asset.id}`)
      byteSize = entry.byteSize
      checksum = entry.checksum
      mimeType = entry.mimeType || asset.mimeType
    } else if (asset.source.kind === 'data') {
      const bytes = decodeDataUrlBytes(asset.source.dataUrl)
      dataBytes.set(asset.id, bytes)
      byteSize = bytes.byteLength
      checksum = await sha256Hex(bytes)
    } else {
      throw new Error(`MISSING_ASSET:${asset.id}`)
    }
    manifestAssets.push({
      id: asset.id,
      kind: asset.kind,
      path: asset.path,
      mimeType,
      byteSize,
      checksum: { algorithm: 'sha256', value: checksum },
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      ...(asset.sampleType ? { sampleType: asset.sampleType } : {}),
      ...(asset.alphaMode ? { alphaMode: asset.alphaMode } : {}),
      bytesBase64: '',
    })
  }
  const manifest: Record<string, unknown> = { ...plan.manifest, assets: manifestAssets }
  return {
    beginRequest: {
      manifest,
      document: plan.document,
      documentSchemaVersion: CANVASFORGE_DOCUMENT_SCHEMA_VERSION,
      ...(plan.previewBytes ? { previewPngBase64: arrayBufferToBase64(plan.previewBytes) } : {}),
    },
    dataBytes,
    entryCount: plan.assets.length + plan.metadataEntries.length + 2 + (plan.previewBytes ? 1 : 0),
  }
}

async function readAssetBytes(asset: PackPlanAsset, store: LocalAssetStore, dataBytes: Map<string, Uint8Array>): Promise<Uint8Array> {
  if (asset.source.kind === 'local') {
    const record = await store.get(asset.source.key)
    if (!record.ok) throw new Error(`MISSING_ASSET:${asset.id}`)
    return new Uint8Array(record.record.data)
  }
  if (asset.source.kind === 'data') {
    const data = dataBytes.get(asset.id)
    if (!data) throw new Error(`MISSING_ASSET:${asset.id}`)
    return data
  }
  throw new Error(`MISSING_ASSET:${asset.id}`)
}

/** 逐资产从 store 读 ArrayBuffer → WASM add_asset；finish 返回容器二进制。 */
export async function packProjectStreaming(plan: ProjectPackPlan, options: PackStreamingOptions): Promise<StreamingPackResult> {
  const { beginRequest, dataBytes, entryCount } = await prepareStreamingPack(plan, options.store)
  let sessionId: number | undefined
  try {
    sessionId = (await options.bridge.beginPack(beginRequest)).sessionId
    for (const asset of plan.assets) {
      await options.bridge.addPackAsset(sessionId, asset.path, await readAssetBytes(asset, options.store, dataBytes))
    }
    for (const entry of plan.metadataEntries) {
      await options.bridge.addPackEntry(sessionId, entry.path, entry.mimeType === 'application/json' ? 'json' : 'binary', entry.bytes)
    }
    const bytes = await options.bridge.finishPack(sessionId)
    sessionId = undefined
    return { bytes, byteSize: bytes.byteLength, entryCount, checksum: await sha256Hex(bytes) }
  } catch (error) {
    if (sessionId !== undefined) { try { await options.bridge.cancelPack(sessionId) } catch { /* session may already be closed */ } }
    throw error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * CANVASFORGE-OPFS-01：Rust drain chunks 直接写入 OPFS writer，避免把完整容器常驻内存。
 * 失败时 cancel session + writer.abort（调用方负责删除半成品文件并回退 Blob）。
 */
export async function packProjectStreamingToOpfs(
  plan: ProjectPackPlan,
  options: PackStreamingOptions & { readonly writer: OpfsProjectWriter },
): Promise<PackToOpfsResult> {
  const { drainPack, finishPackDrained } = options.bridge
  if (!drainPack || !finishPackDrained) throw new OpfsStreamUnsupportedError()
  const { beginRequest, dataBytes, entryCount } = await prepareStreamingPack(plan, options.store)
  let sessionId: number | undefined
  let byteSize = 0
  let closed = false
  const write = async (chunk: Uint8Array): Promise<void> => {
    if (chunk.byteLength === 0) return
    byteSize += chunk.byteLength
    await options.writer.write(chunk)
  }
  try {
    sessionId = (await options.bridge.beginPack(beginRequest)).sessionId
    await write(await drainPack(sessionId))
    for (const asset of plan.assets) {
      await options.bridge.addPackAsset(sessionId, asset.path, await readAssetBytes(asset, options.store, dataBytes))
      await write(await drainPack(sessionId))
    }
    for (const entry of plan.metadataEntries) {
      await options.bridge.addPackEntry(sessionId, entry.path, entry.mimeType === 'application/json' ? 'json' : 'binary', entry.bytes)
      await write(await drainPack(sessionId))
    }
    const tail = await finishPackDrained(sessionId)
    sessionId = undefined
    await write(tail)
    await options.writer.close()
    closed = true
    return { byteSize, entryCount }
  } catch (error) {
    if (sessionId !== undefined) { try { await options.bridge.cancelPack(sessionId) } catch { /* session may already be closed */ } }
    if (!closed) { try { await options.writer.abort() } catch { /* already closed */ } }
    throw error instanceof Error ? error : new Error(String(error))
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer))
      return [...digest].map((value) => value.toString(16).padStart(2, '0')).join('')
    } catch { /* fall through */ }
  }
  let hash = 2166136261
  for (const byte of bytes) { hash ^= byte; hash = Math.imul(hash, 16777619) }
  return `fnv-${(hash >>> 0).toString(16)}`
}

function decodeDataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('INVALID_ASSET:malformed data URL')
  const header = dataUrl.slice(0, comma)
  const payload = dataUrl.slice(comma + 1)
  if (header.endsWith(';base64')) {
    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  }
  return new TextEncoder().encode(decodeURIComponent(payload))
}
