import type { EditorDocument } from '../../core/index.js'
import type {
  CanvasforgeAssetItem,
  CanvasforgeEntryPayload,
  CanvasforgeIssue,
  CanvasforgePackAsset,
  CanvasforgePackRequest,
  CanvasforgePluginDataNamespace,
  CanvasforgeUnpackSuccess,
} from '../../core/project-io/types.js'
import { CANVASFORGE_CONTAINER_VERSION, CANVASFORGE_DOCUMENT_SCHEMA_VERSION } from '../../core/project-io/types.js'
import { createRevisionedDocumentJson } from '../../core/project-io/revision.js'
import { loadRegisteredLocalAsset } from '../../core/assets/local-assets.js'

/**
 * E4-CANVASFORGE-02：编辑器文档 ↔ `.canvasforge` PackRequest / Unpack 结果的纯函数转换。
 *
 * 容器权威读写仍在 Rust（WASM）；这里只做：
 * - 把已确认文档中的 data URL 资产解码成字节、派生容器 asset kind/path；
 * - 把打开时保留的 project extras（未知 manifest 字段/pluginData/extensions/createdAt）回填；
 * - 把 unpack 结果重建为编辑器文档（资产重新编码为 data URL）并透传迁移/诊断。
 */

export interface ProjectExtras {
  /** 打开时保留的完整 manifest（未知字段靠 pack 的 manifest 基础对象回填）。 */
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly pluginData?: Readonly<Record<string, CanvasforgePluginDataNamespace>>
  readonly extensions?: Readonly<Record<string, unknown>>
  readonly createdAt?: string
  /** METADATA-EXTRAS-01：unpack 的独立 metadata 条目（路径 → 原始字节/mime）。 */
  readonly metadata?: Readonly<Record<string, CanvasforgeEntryPayload>>
}

export interface ProjectNotice {
  readonly code: string
  readonly severity: 'fatal' | 'error' | 'warning'
  readonly message: string
  readonly assetId?: string
  readonly entryPath?: string
}

export interface ProjectFailure {
  readonly ok: false
  readonly code: string
  readonly message: string
  readonly diagnostics?: readonly ProjectNotice[]
}

export interface BuildPackRequestSuccess {
  readonly ok: true
  readonly request: CanvasforgePackRequest
  readonly notices: readonly ProjectNotice[]
}

export type BuildPackRequestResult = BuildPackRequestSuccess | ProjectFailure

export interface ApplyUnpackedProjectSuccess {
  readonly ok: true
  readonly document: EditorDocument
  readonly extras: ProjectExtras
  readonly notices: readonly ProjectNotice[]
  readonly preview?: CanvasforgeEntryPayload
}

export type ApplyUnpackedProjectResult = ApplyUnpackedProjectSuccess | ProjectFailure


export interface NormalizedProjectMetadata {
  readonly entries: readonly { readonly path: string; readonly payload: CanvasforgeEntryPayload }[]
  readonly references: Readonly<Record<string, { readonly byteSize: number; readonly mimeType: string }>>
}

/** 归一化 extras.metadata：统一 `metadata/` 前缀、拒绝重复/不安全路径；无条目返回空。 */
export function normalizeProjectMetadata(metadata: Readonly<Record<string, CanvasforgeEntryPayload>> | undefined): { readonly ok: true; readonly normalized: NormalizedProjectMetadata } | { readonly ok: false; readonly code: string; readonly message: string } {
  const entries: { path: string; payload: CanvasforgeEntryPayload }[] = []
  const references: Record<string, { byteSize: number; mimeType: string }> = {}
  for (const [name, payload] of Object.entries(metadata ?? {})) {
    const path = name.startsWith('metadata/') ? name : `metadata/${name}`
    if (path === 'metadata/' || path.startsWith('/') || path.includes('\\') || path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
      return { ok: false, code: 'INVALID_METADATA', message: `metadata path is unsafe: ${name}` }
    }
    if (references[path]) return { ok: false, code: 'DUPLICATE_METADATA', message: `duplicate metadata path: ${path}` }
    if (typeof payload?.bytesBase64 !== 'string') return { ok: false, code: 'INVALID_METADATA', message: `metadata ${name} is missing bytesBase64` }
    let bytes: Uint8Array
    try { bytes = base64ToBytes(payload.bytesBase64) } catch { return { ok: false, code: 'INVALID_METADATA', message: `metadata ${name} bytesBase64 is invalid` } }
    references[path] = { byteSize: bytes.byteLength, mimeType: payload.mimeType || 'application/octet-stream' }
    entries.push({ path, payload: { ...payload, mimeType: payload.mimeType || 'application/octet-stream' } })
  }
  return { ok: true, normalized: { entries, references } }
}
export const DEFAULT_GENERATOR = '@canvasforge/editor'

function issueNotice(issue: CanvasforgeIssue): ProjectNotice {
  return {
    code: issue.code,
    severity: issue.severity === 'fatal' ? 'fatal' : issue.severity,
    message: issue.message,
    ...(issue.assetId ? { assetId: issue.assetId } : {}),
    ...(issue.entryPath ? { entryPath: issue.entryPath } : {}),
  }
}

function diagnosticsNotices(issues: readonly CanvasforgeIssue[] | undefined): ProjectNotice[] {
  return (issues ?? []).map(issueNotice)
}

export function arrayBufferToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function safeSegment(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, '_')
  return safe.length > 0 ? safe : 'asset'
}

export function extensionForMime(mime: string): string {
  switch (mime) {
    case 'image/png': return 'png'
    case 'image/jpeg': return 'jpg'
    case 'image/webp': return 'webp'
    case 'image/svg+xml': return 'svg'
    case 'font/ttf': return 'ttf'
    case 'font/otf': return 'otf'
    default: return 'bin'
  }
}

export interface DecodedDataUrl {
  readonly bytes: Uint8Array
  readonly mimeType: string
}

/** 解码 `data:` URL（支持 base64 与 percent-encoded）；外部/host 引用返回 error。 */
export function decodeDataUrlAsset(source: unknown): { readonly ok: true; readonly decoded: DecodedDataUrl } | { readonly ok: false; readonly code: string; readonly message: string } {
  if (typeof source !== 'object' || source === null) {
    return { ok: false, code: 'INVALID_ASSET', message: 'asset source is missing' }
  }
  const record = source as { kind?: unknown; data?: unknown; url?: unknown }
  if (record.kind !== 'data' || typeof record.data !== 'string') {
    return { ok: false, code: 'EXTERNAL_ASSET_UNSUPPORTED', message: 'external assets are not allowed in v1 containers' }
  }
  const dataUrl = record.data
  const match = /^data:([^;,]+)((?:;[^;,]+)*),(.*)$/s.exec(dataUrl)
  if (!match) return { ok: false, code: 'INVALID_ASSET', message: 'asset data URL is malformed' }
  const mimeType = match[1]!
  const parameters = match[2]!
  const payload = match[3]!
  const isBase64 = /;base64(?:;|$)/i.test(parameters)
  try {
    const bytes = isBase64
      ? base64ToBytes(payload)
      : Uint8Array.from(decodeURIComponent(payload), (character) => character.codePointAt(0) ?? 0)
    return { ok: true, decoded: { bytes, mimeType } }
  } catch {
    if (!isBase64) {
      // 未编码的 inline data URL（例如 `data:image/svg+xml,<svg…>`）：按 UTF-8 原样取字节。
      return { ok: true, decoded: { bytes: new TextEncoder().encode(payload), mimeType } }
    }
    return { ok: false, code: 'INVALID_ASSET', message: 'asset data URL payload could not be decoded' }
  }
}

export function containerAssetKind(document: EditorDocument, assetId: string): string {
  for (const layer of Object.values(document.layers)) {
    if (layer.mask?.assetId === assetId) return 'mask'
  }
  return 'original'
}

export function maskAssetIds(document: EditorDocument): Set<string> {
  const ids = new Set<string>()
  for (const layer of Object.values(document.layers)) {
    if (layer.mask?.assetId) ids.add(layer.mask.assetId)
  }
  return ids
}

/** 文档 → PackRequest（纯函数；preview 字节由调用方用 Rust 编码路径生成）。 */
export function buildPackRequest(
  document: EditorDocument,
  extras: ProjectExtras | undefined,
  previewBytes: Uint8Array | undefined,
  now: Date = new Date(),
): BuildPackRequestResult {
  const isoNow = now.toISOString()
  const notices: ProjectNotice[] = []
  const assets: CanvasforgePackAsset[] = []
  const maskIds = maskAssetIds(document)
  const seenPaths = new Set<string>()
  for (const asset of Object.values(document.assets)) {
    const decoded = decodeDataUrlAsset(asset.source)
    if (!decoded.ok) {
      return {
        ok: false,
        code: decoded.code,
        message: `${decoded.message} (asset ${asset.id})`,
        diagnostics: notices,
      }
    }
    const kind = maskIds.has(asset.id) ? 'mask' : containerAssetKind(document, asset.id)
    const safeId = safeSegment(asset.id)
    let path = `assets/${kind}/${safeId}.${extensionForMime(decoded.decoded.mimeType)}`
    let suffix = 1
    while (seenPaths.has(path)) {
      path = `assets/${kind}/${safeId}-${suffix}.${extensionForMime(decoded.decoded.mimeType)}`
      suffix += 1
    }
    seenPaths.add(path)
    assets.push({
      id: asset.id,
      kind,
      mimeType: asset.mimeType || decoded.decoded.mimeType,
      path,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      ...(asset.kind === 'image' ? { sampleType: 'u8', alphaMode: 'straight' } : {}),
      bytesBase64: arrayBufferToBase64(decoded.decoded.bytes),
    })
  }

  return assemblePackRequest(document, extras, previewBytes, now, assets, notices)
}



export interface AsyncPackOptions {
  readonly resolveLocalAsset?: (key: string) => Promise<Blob | undefined>
}

/** buildPackRequest 的 async 版本：local source 从 IndexedDB 读取字节后内嵌（文档 JSON 仍保留 local 引用）。 */
export async function buildPackRequestAsync(
  document: EditorDocument,
  extras: ProjectExtras | undefined,
  previewBytes: Uint8Array | undefined,
  now: Date = new Date(),
  options: AsyncPackOptions = {},
): Promise<BuildPackRequestResult> {
  const notices: ProjectNotice[] = []
  const assets: CanvasforgePackAsset[] = []
  const maskIds = maskAssetIds(document)
  const seenPaths = new Set<string>()
  for (const asset of Object.values(document.assets)) {
    let bytes: Uint8Array
    let mimeType: string
    if (asset.source.kind === 'local') {
      const blob = await (options.resolveLocalAsset?.(asset.source.key) ?? loadRegisteredLocalAsset(asset.source.key))
      if (!blob) {
        return { ok: false, code: 'MISSING_ASSET', message: `local asset ${asset.id} is missing from IndexedDB`, diagnostics: notices }
      }
      bytes = new Uint8Array(await blob.arrayBuffer())
      mimeType = asset.mimeType || blob.type || asset.source.mimeType || 'application/octet-stream'
    } else {
      const decoded = decodeDataUrlAsset(asset.source)
      if (!decoded.ok) return { ok: false, code: decoded.code, message: `${decoded.message} (asset ${asset.id})`, diagnostics: notices }
      bytes = decoded.decoded.bytes
      mimeType = asset.mimeType || decoded.decoded.mimeType
    }
    const kind = maskIds.has(asset.id) ? 'mask' : containerAssetKind(document, asset.id)
    const safeId = safeSegment(asset.id)
    let path = `assets/${kind}/${safeId}.${extensionForMime(mimeType)}`
    let suffix = 1
    while (seenPaths.has(path)) { path = `assets/${kind}/${safeId}-${suffix}.${extensionForMime(mimeType)}`; suffix += 1 }
    seenPaths.add(path)
    assets.push({
      id: asset.id,
      kind,
      mimeType,
      path,
      ...(asset.width ? { width: asset.width } : {}),
      ...(asset.height ? { height: asset.height } : {}),
      ...(asset.kind === 'image' ? { sampleType: 'u8', alphaMode: 'straight' } : {}),
      bytesBase64: arrayBufferToBase64(bytes),
    })
  }
  return assemblePackRequest(document, extras, previewBytes, now, assets, notices)
}

function assemblePackRequest(
  document: EditorDocument,
  extras: ProjectExtras | undefined,
  previewBytes: Uint8Array | undefined,
  now: Date,
  assets: CanvasforgePackAsset[],
  notices: ProjectNotice[],
): BuildPackRequestResult {
  const isoNow = now.toISOString()
  // Q20：document.json 的 revision 由这里**统一写入**；manifest.previewSourceRevision 必须
  // 使用同一次计算得到的值，保证"文档与预览是同一快照"。字段非法时 fail closed。
  const revisioned = createRevisionedDocumentJson(document, CANVASFORGE_DOCUMENT_SCHEMA_VERSION)
  if (!revisioned.ok) {
    return { ok: false, code: revisioned.code, message: revisioned.message, diagnostics: notices }
  }
  const documentJson = revisioned.document
  const manifest = { ...(extras?.manifest ?? {}) } as Record<string, unknown>
  delete manifest.assets
  delete manifest.pluginData
  delete manifest.preview
  delete manifest.thumbnail
  delete manifest.previewSourceRevision
  delete manifest.metadata
  manifest.format = 'canvasforge'
  manifest.containerVersion = CANVASFORGE_CONTAINER_VERSION
  manifest.documentSchemaVersion = CANVASFORGE_DOCUMENT_SCHEMA_VERSION
  manifest.document = 'document.json'
  manifest.createdAt = extras?.createdAt ?? (typeof manifest.createdAt === 'string' ? manifest.createdAt : isoNow)
  manifest.updatedAt = isoNow
  manifest.generator = DEFAULT_GENERATOR
  // Q20：与 document.json 使用**同一** revision 快照（不再就地读取 document.metadata，
  // 避免两处取值不一致）。此处已是校验过的安全非负整数。
  manifest.previewSourceRevision = revisioned.revision
  const extensions = extras?.extensions ?? (manifest.extensions as Record<string, unknown> | undefined)
  if (extensions) manifest.extensions = extensions
  else manifest.extensions = {}
  const normalizedMetadata = normalizeProjectMetadata(extras?.metadata)
  if (!normalizedMetadata.ok) {
    return { ok: false, code: normalizedMetadata.code, message: normalizedMetadata.message, diagnostics: notices }
  }
  const declaredMetadata = (extras?.manifest?.metadata as Record<string, unknown> | undefined)
  if (declaredMetadata && typeof declaredMetadata === 'object' && !Array.isArray(declaredMetadata)) {
    const missing = Object.keys(declaredMetadata).filter((path) => !normalizedMetadata.normalized.references[path])
    if (missing.length > 0) {
      return { ok: false, code: 'MISSING_METADATA', message: `manifest metadata entries are missing bytes: ${missing.join(', ')}`, diagnostics: notices }
    }
  }
  if (normalizedMetadata.normalized.entries.length > 0) {
    manifest.metadata = { ...(declaredMetadata ?? {}), ...normalizedMetadata.normalized.references }
  } else {
    delete manifest.metadata
  }

  const request: CanvasforgePackRequest = {
    manifest,
    document: documentJson,
    documentSchemaVersion: CANVASFORGE_DOCUMENT_SCHEMA_VERSION,
    assets,
    pluginData: extras?.pluginData ?? {},
    ...(normalizedMetadata.normalized.entries.length > 0
      ? { metadata: Object.fromEntries(normalizedMetadata.normalized.entries.map((entry) => [entry.path, { bytesBase64: entry.payload.bytesBase64, mimeType: entry.payload.mimeType }])) }
      : {}),
    ...(previewBytes ? { preview: { bytesBase64: arrayBufferToBase64(previewBytes), mimeType: 'image/png' } } : {}),
    createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : isoNow,
    updatedAt: isoNow,
    generator: DEFAULT_GENERATOR,
    ...(extensions ? { extensions } : {}),
  }
  return { ok: true, request, notices }
}

function documentAssetKind(mimeType: string): 'image' | 'font' {
  return mimeType.startsWith('font/') || mimeType === 'application/font-woff' ? 'font' : 'image'
}

/** unpack 成功结果 → 编辑器文档 + project extras（未知数据保留供再保存）。 */
function normalizeUnpackedMetadata(metadata: Readonly<Record<string, CanvasforgeEntryPayload>> | undefined): Readonly<Record<string, CanvasforgeEntryPayload>> | undefined {
  if (!metadata || Object.keys(metadata).length === 0) return undefined
  return Object.fromEntries(Object.entries(metadata).map(([path, payload]) => [path, {
    ...payload,
    mimeType: typeof payload.mimeType === 'string' && payload.mimeType.trim() ? payload.mimeType : 'application/octet-stream',
  }]))
}

export function applyUnpackedProject(result: CanvasforgeUnpackSuccess): ApplyUnpackedProjectResult {
  if (!result.document || typeof result.document !== 'object') {
    return { ok: false, code: 'INVALID_DOCUMENT', message: 'unpacked project has no document object' }
  }
  const notices: ProjectNotice[] = []
  for (const migration of result.migrations) {
    notices.push({ code: 'MIGRATION_APPLIED', severity: 'warning', message: `migrated project: ${JSON.stringify(migration)}` })
  }
  notices.push(...diagnosticsNotices(result.diagnostics))

  const document = structuredClone(result.document) as unknown as EditorDocument
  const assets: Record<string, unknown> = { ...(document.assets ?? {}) }
  for (const asset of result.assets as readonly CanvasforgeAssetItem[]) {
    if (!asset.bytesBase64) continue
    const mimeType = typeof asset.mimeType === 'string' ? asset.mimeType : 'application/octet-stream'
    const existing = assets[asset.id] as Record<string, unknown> | undefined
    assets[asset.id] = {
      ...existing,
      id: asset.id,
      kind: documentAssetKind(mimeType),
      mimeType,
      source: { kind: 'data', data: `data:${mimeType};base64,${asset.bytesBase64}` },
      ...(typeof asset.width === 'number' ? { width: asset.width } : {}),
      ...(typeof asset.height === 'number' ? { height: asset.height } : {}),
    }
  }
  document.assets = assets as EditorDocument['assets']
  const metadata = normalizeUnpackedMetadata(result.metadata)
  const extras: ProjectExtras = {
    manifest: result.manifest,
    pluginData: result.pluginData,
    extensions: (result.manifest.extensions as Record<string, unknown> | undefined) ?? {},
    createdAt: typeof result.manifest.createdAt === 'string' ? result.manifest.createdAt : undefined,
    ...(metadata ? { metadata } : {}),
  }
  return {
    ok: true,
    document,
    extras,
    notices,
    ...(result.preview ? { preview: result.preview } : {}),
  }
}

export interface AsyncUnpackOptions {
  readonly threshold?: number
  readonly putLocalAsset?: (blob: Blob, meta: { readonly mimeType: string }) => Promise<{ readonly key: string; readonly byteSize: number; readonly checksum?: string } | undefined>
}

/** 打开工程：大资产写入 IndexedDB 并保留 local source；小资产/失败回退 data URL（不静默丢）。 */
export async function applyUnpackedProjectAsync(result: CanvasforgeUnpackSuccess, options: AsyncUnpackOptions = {}): Promise<ApplyUnpackedProjectResult> {
  if (!result.document || typeof result.document !== 'object') {
    return { ok: false, code: 'INVALID_DOCUMENT', message: 'unpacked project has no document object' }
  }
  const notices: ProjectNotice[] = []
  for (const migration of result.migrations) notices.push({ code: 'MIGRATION_APPLIED', severity: 'warning', message: `migrated project: ${JSON.stringify(migration)}` })
  notices.push(...diagnosticsNotices(result.diagnostics))
  const threshold = options.threshold ?? 2 * 1024 * 1024
  const document = structuredClone(result.document) as unknown as EditorDocument
  const assets: Record<string, unknown> = { ...(document.assets ?? {}) }
  for (const asset of result.assets as readonly CanvasforgeAssetItem[]) {
    if (!asset.bytesBase64) continue
    const mimeType = typeof asset.mimeType === 'string' ? asset.mimeType : 'application/octet-stream'
    const existing = assets[asset.id] as Record<string, unknown> | undefined
    const bytes = base64ToBytes(asset.bytesBase64)
    let source: Record<string, unknown> = { kind: 'data', data: `data:${mimeType};base64,${asset.bytesBase64}` }
    if (bytes.length >= threshold && options.putLocalAsset) {
      try {
        const stored = await options.putLocalAsset(new Blob([bytes as unknown as BlobPart], { type: mimeType }), { mimeType })
        if (stored) source = { kind: 'local', store: 'indexeddb', key: stored.key, mimeType, byteSize: stored.byteSize, ...(stored.checksum ? { checksum: stored.checksum } : {}) }
        else notices.push({ code: 'LOCAL_ASSET_STORE_FAILED', severity: 'warning', message: `asset ${asset.id} could not be stored locally; embedded as data URL`, assetId: asset.id })
      } catch {
        notices.push({ code: 'LOCAL_ASSET_STORE_FAILED', severity: 'warning', message: `asset ${asset.id} could not be stored locally; embedded as data URL`, assetId: asset.id })
      }
    }
    assets[asset.id] = {
      ...existing,
      id: asset.id,
      kind: documentAssetKind(mimeType),
      mimeType,
      source,
      ...(typeof asset.width === 'number' ? { width: asset.width } : {}),
      ...(typeof asset.height === 'number' ? { height: asset.height } : {}),
    }
  }
  document.assets = assets as EditorDocument['assets']
  const metadata = normalizeUnpackedMetadata(result.metadata)
  const extras: ProjectExtras = {
    manifest: result.manifest,
    pluginData: result.pluginData,
    extensions: (result.manifest.extensions as Record<string, unknown> | undefined) ?? {},
    createdAt: typeof result.manifest.createdAt === 'string' ? result.manifest.createdAt : undefined,
    ...(metadata ? { metadata } : {}),
  }
  return { ok: true, document, extras, notices, ...(result.preview ? { preview: result.preview } : {}) }
}

export class ProjectDirtyTracker {
  private dirty = false

  get isDirty(): boolean {
    return this.dirty
  }

  markEdited(): void {
    this.dirty = true
  }

  markSaved(): void {
    this.dirty = false
  }

  markLoaded(): void {
    this.dirty = false
  }
}

/** 结构化错误 → i18n notice key（本地化文案在 bundles 里）。 */
export function projectErrorNoticeKey(code: string): string {
  const known = new Set([
    'CONTAINER_CORRUPT',
    'INVALID_MANIFEST',
    'INVALID_DOCUMENT',
    'FUTURE_CONTAINER_VERSION',
    'MIGRATION_REQUIRED',
    'MIGRATION_FAILED',
    'UNSAFE_ENTRY',
    'MISSING_ASSET',
    'CHECKSUM_MISMATCH',
    'ASSET_SIZE_MISMATCH',
    'PREVIEW_REVISION_MISMATCH',
    'UNKNOWN_CRITICAL_EXTENSION',
    'DUPLICATE_ASSET_ID',
    'UNSUPPORTED_SAMPLE_TYPE',
    'PREVIEW_INVALID',
    'CODEC_UNAVAILABLE',
    'EXTERNAL_ASSET_UNSUPPORTED',
    'INVALID_ASSET',
    'INVALID_RESPONSE',
    'INVALID_REQUEST',
    'INVALID_RESPONSE',
    'PACK_FAILED',
    'UNPACK_FAILED',
    'MIGRATION_APPLIED',
    'PREVIEW_REVISION_MISSING',
    'ABORTED',
    'ENCODE_FAILED',
  ])
  if (known.has(code)) return `editor.project.error.${code}`
  return 'editor.project.error.unknown'
}
