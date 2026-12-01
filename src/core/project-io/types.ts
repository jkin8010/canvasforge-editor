/**
 * E4-CANVASFORGE-01：`.mopng` v1 容器类型（Rust project_io 的结构化镜像）。
 *
 * 这些类型只描述 JSON 契约；容器解析/校验/checksum 的权威实现永远在 Rust。
 */

export type CanvasforgeErrorCode =
  | 'CONTAINER_CORRUPT'
  | 'INVALID_MANIFEST'
  | 'INVALID_DOCUMENT'
  | 'FUTURE_CONTAINER_VERSION'
  | 'MIGRATION_REQUIRED'
  | 'MIGRATION_FAILED'
  | 'UNSAFE_ENTRY'
  | 'MISSING_ASSET'
  | 'CHECKSUM_MISMATCH'
  | 'ASSET_SIZE_MISMATCH'
  | 'PREVIEW_REVISION_MISMATCH'
  | 'UNKNOWN_CRITICAL_EXTENSION'
  | 'DUPLICATE_ASSET_ID'
  | 'UNSUPPORTED_SAMPLE_TYPE'
  | 'PREVIEW_INVALID'
  | 'MIGRATED_MASK_ALPHA_MODE'
  | 'MIGRATED_ASSET_CHECKSUM'
  | 'MIGRATED_ASSET_SAMPLE_TYPE'
  | 'SOURCE_REVISION_UNKNOWN'
  | 'PLUGIN_DATA_UNREADABLE'

export type CanvasforgeErrorCategory =
  | 'container'
  | 'version'
  | 'structure'
  | 'integrity'
  | 'resource'
  | 'plugin'
  | 'io'
  | 'capability'
  | 'internal'

export type CanvasforgeErrorSeverity = 'fatal' | 'error' | 'warning'

export type CanvasforgeRecoveryMode = 'none' | 'preview-only' | 'read-only' | 'partial' | 'normal'

export interface CanvasforgeIssue {
  readonly code: CanvasforgeErrorCode
  readonly category: CanvasforgeErrorCategory
  readonly severity: CanvasforgeErrorSeverity
  readonly recoverable: boolean
  readonly message: string
  readonly entryPath?: string
  readonly assetId?: string
  readonly details?: unknown
}

export interface CanvasforgeRecovery {
  readonly mode: CanvasforgeRecoveryMode
  readonly opened: boolean
  readonly editable: boolean
  readonly writable: boolean
  readonly usableAssets: readonly string[]
  readonly blockedAssets: readonly string[]
}

export interface CanvasforgeEntryPayload {
  readonly bytesBase64: string
  readonly mimeType: string
  readonly stale?: boolean
  readonly valid?: boolean
}

export interface CanvasforgeAssetItem {
  readonly id: string
  readonly kind: string
  readonly path: string
  readonly mimeType: string
  readonly byteSize: number
  readonly width?: number
  readonly height?: number
  readonly sampleType?: string
  readonly alphaMode?: string
  readonly colorSpace?: unknown
  readonly transferFunction?: string
  readonly checksum?: { readonly algorithm: 'sha256'; readonly value: string } | string
  readonly sourceRevision?: unknown
  readonly metadata?: unknown
  readonly state?: 'ok' | 'missing' | 'corrupted'
  readonly bytesBase64?: string
  readonly [key: string]: unknown
}

export interface CanvasforgePluginBlob {
  readonly path: string
  readonly bytesBase64?: string
  readonly checksum?: { readonly algorithm: 'sha256'; readonly value: string }
  readonly state?: string
}

export interface CanvasforgePluginDataNamespace {
  readonly dataSchemaVersion?: number
  readonly pluginVersion?: string
  readonly blobs?: readonly CanvasforgePluginBlob[]
  readonly [key: string]: unknown
}

export interface CanvasforgePackAsset extends Record<string, unknown> {
  readonly id: string
  readonly kind: string
  readonly mimeType: string
  readonly path?: string
  readonly width?: number
  readonly height?: number
  readonly sampleType?: string
  readonly alphaMode?: string
  readonly colorSpace?: unknown
  readonly transferFunction?: string
  readonly metadata?: unknown
  readonly sourceRevision?: unknown
  readonly bytesBase64: string
}

export interface CanvasforgePackRequest {
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly document: Readonly<Record<string, unknown>>
  readonly documentSchemaVersion?: number
  readonly assets?: readonly CanvasforgePackAsset[]
  readonly pluginData?: Readonly<Record<string, CanvasforgePluginDataNamespace>>
  readonly metadata?: Readonly<Record<string, { readonly bytesBase64: string; readonly mimeType?: string } | string>>
  readonly preview?: CanvasforgeEntryPayload
  readonly thumbnail?: CanvasforgeEntryPayload
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly generator?: string
  readonly extensions?: Readonly<Record<string, unknown>>
}

export interface CanvasforgeUnpackSuccess {
  readonly ok: true
  readonly manifest: Record<string, unknown>
  readonly document: Record<string, unknown>
  readonly documentSchemaVersion: number
  readonly assets: readonly CanvasforgeAssetItem[]
  readonly pluginData: Readonly<Record<string, CanvasforgePluginDataNamespace>>
  readonly metadata: Readonly<Record<string, CanvasforgeEntryPayload>>
  readonly preview?: CanvasforgeEntryPayload
  readonly thumbnail?: CanvasforgeEntryPayload
  readonly diagnostics: readonly CanvasforgeIssue[]
  readonly migrations: readonly unknown[]
  readonly recovery: CanvasforgeRecovery
}

export interface CanvasforgeUnpackError {
  readonly ok: false
  readonly error: CanvasforgeIssue
  readonly recovery: CanvasforgeRecovery
  readonly diagnostics?: readonly CanvasforgeIssue[]
  readonly preview?: CanvasforgeEntryPayload
}

export type CanvasforgeUnpackResult = CanvasforgeUnpackSuccess | CanvasforgeUnpackError
export type CanvasforgeUnpackResponse = CanvasforgeUnpackResult & { readonly [key: string]: unknown }

export const CANVASFORGE_CONTAINER_VERSION = 1
export const CANVASFORGE_DOCUMENT_SCHEMA_VERSION = 1
/**
 * 工程容器的媒体类型。字面值与其他实现（Rust / 宿主）保持一致，
 * 常量名不绑定任何宿主产品标识。
 */
export const PROJECT_MEDIA_TYPE = 'application/x-mopng'
