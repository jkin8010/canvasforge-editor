import { registerLocalAssetLoader, registerLocalAssetUrl, releaseLocalAssetUrl } from '../../core/assets/local-assets.js'

/** STORAGE-01：IndexedDB 大资产存储（默认库 `canvasforge-assets`，store `assets`）。 */
export const LOCAL_ASSET_THRESHOLD = 2 * 1024 * 1024
export const LOCAL_ASSET_DB_NAME = 'canvasforge-assets'
export const LOCAL_ASSET_STORE_NAME = 'assets'
const DB_VERSION = 1

export interface LocalAssetRecord {
  readonly key: string
  /** 存 ArrayBuffer 而非 Blob：WebKit IndexedDB 对 Blob 序列化不稳定。 */
  readonly data: ArrayBuffer
  readonly mimeType: string
  readonly byteSize: number
  readonly checksum?: string
  readonly updatedAt: number
}

export interface LocalAssetEntry {
  readonly key: string
  readonly byteSize: number
  readonly mimeType: string
  readonly checksum?: string
  readonly updatedAt: number
}

export interface LocalAssetMeta {
  readonly mimeType?: string
  readonly checksum?: string
}

export type LocalAssetStoreErrorCode = 'STORAGE_UNAVAILABLE' | 'WRITE_FAILED' | 'QUOTA_EXCEEDED' | 'READ_FAILED' | 'DELETE_FAILED' | 'NOT_FOUND'

export interface LocalAssetStoreError {
  readonly ok: false
  readonly error: { readonly code: LocalAssetStoreErrorCode; readonly message: string }
}

export interface LocalAssetPutSuccess {
  readonly ok: true
  readonly key: string
  readonly byteSize: number
  readonly checksum?: string
  readonly objectUrl: string
  readonly deduplicated: boolean
}

export interface LocalAssetGetSuccess {
  readonly ok: true
  readonly record: LocalAssetRecord
}

export type LocalAssetPutResult = LocalAssetPutSuccess | LocalAssetStoreError
export type LocalAssetGetResult = LocalAssetGetSuccess | LocalAssetStoreError
export type LocalAssetBooleanResult = { readonly ok: true; readonly value: boolean } | LocalAssetStoreError
export type LocalAssetUsageResult = { readonly ok: true; readonly keys: number; readonly bytes: number } | LocalAssetStoreError
export type LocalAssetVoidResult = { readonly ok: true } | LocalAssetStoreError

export interface LocalAssetBackend {
  put(record: LocalAssetRecord): Promise<void>
  get(key: string): Promise<LocalAssetRecord | undefined>
  delete(key: string): Promise<void>
  has(key: string): Promise<boolean>
  keys(): Promise<string[]>
  clear(): Promise<void>
}

function error(code: LocalAssetStoreErrorCode, message: string): LocalAssetStoreError {
  return { ok: false, error: { code, message } }
}

function openDatabase(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try { request = factory.open(LOCAL_ASSET_DB_NAME, DB_VERSION) } catch (caught) { reject(caught); return }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(LOCAL_ASSET_STORE_NAME)) db.createObjectStore(LOCAL_ASSET_STORE_NAME, { keyPath: 'key' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
}

/** 真实 IndexedDB 后端；测试可注入内存 fake。 */
export class IndexedDbAssetBackend implements LocalAssetBackend {
  constructor(private readonly factory?: IDBFactory) {}

  private async db(): Promise<IDBDatabase> { return openDatabase(this.factory ?? indexedDB) }

  private async transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db()
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(LOCAL_ASSET_STORE_NAME, mode)
      const request = run(transaction.objectStore(LOCAL_ASSET_STORE_NAME))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      transaction.oncomplete = () => db.close()
      transaction.onerror = () => { db.close(); reject(transaction.error) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    })
  }

  async put(record: LocalAssetRecord): Promise<void> { await this.transaction('readwrite', (store) => store.put(record)) }
  async get(key: string): Promise<LocalAssetRecord | undefined> { return this.transaction('readonly', (store) => store.get(key)) as Promise<LocalAssetRecord | undefined> }
  async delete(key: string): Promise<void> { await this.transaction('readwrite', (store) => store.delete(key)) }
  async has(key: string): Promise<boolean> { const value = await this.transaction('readonly', (store) => store.get(key)); return value !== undefined }
  async keys(): Promise<string[]> { return this.transaction('readonly', (store) => store.getAllKeys()) as Promise<string[]> }
  async clear(): Promise<void> { await this.transaction('readwrite', (store) => store.clear()) }
}

export class LocalAssetStore {
  constructor(private readonly backend: LocalAssetBackend = new IndexedDbAssetBackend()) {}

  async put(key: string, blob: Blob, meta: LocalAssetMeta = {}): Promise<LocalAssetPutResult> {
    if (failNextWriteForTest) {
      failNextWriteForTest = false
      return error('WRITE_FAILED', 'Injected IndexedDB write failure (test hook)')
    }
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const checksum = meta.checksum ?? await sha256Hex(bytes)
      const existing = await this.backend.get(key)
      if (existing) {
        const existingBytes = new Uint8Array(existing.data)
        if (existingBytes.length === bytes.length && (await sha256Hex(existingBytes)) === checksum) {
          return { ok: true, key, byteSize: bytes.length, checksum, objectUrl: registerObjectUrl(key, blob), deduplicated: true }
        }
      }
      const record: LocalAssetRecord = { key, data: bytes.buffer as ArrayBuffer, mimeType: meta.mimeType ?? blob.type ?? 'application/octet-stream', byteSize: bytes.length, checksum, updatedAt: Date.now() }
      await this.backend.put(record)
      return { ok: true, key, byteSize: bytes.length, checksum, objectUrl: registerObjectUrl(key, blob), deduplicated: false }
    } catch (caught) {
      const name = caught instanceof DOMException ? caught.name : ''
      return error(name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED' : 'WRITE_FAILED', caught instanceof Error ? caught.message : 'IndexedDB write failed')
    }
  }

  async putBlob(blob: Blob, meta: LocalAssetMeta = {}): Promise<LocalAssetPutResult> {
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const checksum = meta.checksum ?? await sha256Hex(bytes)
      return this.put(checksum, blob, { ...meta, checksum })
    } catch (caught) {
      return error('WRITE_FAILED', caught instanceof Error ? caught.message : 'IndexedDB write failed')
    }
  }

  async get(key: string): Promise<LocalAssetGetResult> {
    try {
      const record = await this.backend.get(key)
      return record ? { ok: true, record } : error('NOT_FOUND', `Asset ${key} is not in IndexedDB`)
    } catch (caught) {
      return error('READ_FAILED', caught instanceof Error ? caught.message : 'IndexedDB read failed')
    }
  }

  async getBlob(key: string): Promise<Blob | undefined> {
    const result = await this.get(key)
    return result.ok ? new Blob([result.record.data], { type: result.record.mimeType }) : undefined
  }

  async delete(key: string): Promise<LocalAssetVoidResult> {
    try { await this.backend.delete(key); return { ok: true } } catch (caught) { return error('DELETE_FAILED', caught instanceof Error ? caught.message : 'IndexedDB delete failed') }
  }

  /** CACHE-01：删除未引用 key；referencedKeys 中的 key 一律拒绝（双保险）。 */
  async deleteKeys(keys: readonly string[], referencedKeys: ReadonlySet<string> = new Set()): Promise<{ readonly ok: true; readonly deleted: readonly string[]; readonly skippedReferenced: readonly string[] } | LocalAssetStoreError> {
    const deleted: string[] = []
    const skippedReferenced: string[] = []
    try {
      for (const key of new Set(keys)) {
        if (referencedKeys.has(key)) { skippedReferenced.push(key); continue }
        const exists = await this.backend.has(key)
        if (!exists) continue
        await this.backend.delete(key)
        releaseLocalAssetUrl(key)
        deleted.push(key)
      }
      return { ok: true, deleted, skippedReferenced }
    } catch (caught) {
      return error('DELETE_FAILED', caught instanceof Error ? caught.message : 'IndexedDB delete failed')
    }
  }

  async has(key: string): Promise<LocalAssetBooleanResult> {
    try { return { ok: true, value: await this.backend.has(key) } } catch (caught) { return error('STORAGE_UNAVAILABLE', caught instanceof Error ? caught.message : 'IndexedDB unavailable') }
  }

  async keys(): Promise<{ readonly ok: true; readonly keys: readonly string[] } | LocalAssetStoreError> {
    try { return { ok: true, keys: await this.backend.keys() } } catch (caught) { return error('STORAGE_UNAVAILABLE', caught instanceof Error ? caught.message : 'IndexedDB unavailable') }
  }

  async listEntries(): Promise<{ readonly ok: true; readonly entries: readonly LocalAssetEntry[] } | LocalAssetStoreError> {
    try {
      const keys = await this.backend.keys()
      const entries: LocalAssetEntry[] = []
      for (const key of keys) {
        const record = await this.backend.get(key)
        if (record) entries.push({ key, byteSize: record.byteSize, mimeType: record.mimeType, ...(record.checksum ? { checksum: record.checksum } : {}), updatedAt: record.updatedAt })
      }
      return { ok: true, entries }
    } catch (caught) {
      return error('STORAGE_UNAVAILABLE', caught instanceof Error ? caught.message : 'IndexedDB unavailable')
    }
  }

  async usage(): Promise<LocalAssetUsageResult> {
    try {
      const keys = await this.backend.keys()
      let bytes = 0
      for (const key of keys) {
        const record = await this.backend.get(key)
        if (record) bytes += record.byteSize
      }
      return { ok: true, keys: keys.length, bytes }
    } catch (caught) {
      return error('STORAGE_UNAVAILABLE', caught instanceof Error ? caught.message : 'IndexedDB unavailable')
    }
  }

  async clearAll(): Promise<LocalAssetVoidResult> {
    try { await this.backend.clear(); return { ok: true } } catch (caught) { return error('STORAGE_UNAVAILABLE', caught instanceof Error ? caught.message : 'IndexedDB unavailable') }
  }
}

let failNextWriteForTest = false

/** 仅 ?storage-test=1 E2E：模拟下一次 IndexedDB 写入失败。 */
export function setLocalAssetWriteFailureForTest(value: boolean): void {
  failNextWriteForTest = value
}

const defaultStore = new LocalAssetStore()
registerLocalAssetLoader((key) => defaultStore.getBlob(key))

export function getLocalAssetStore(): LocalAssetStore { return defaultStore }

/** 生产固定 2MB；`?storage-test=1&storage-threshold=N` 仅供 E2E 注入较小阈值。 */
export function getLocalAssetThreshold(): number {
  if (typeof window === 'undefined') return LOCAL_ASSET_THRESHOLD
  const params = new URLSearchParams(window.location.search)
  if (params.get('storage-test') !== '1') return LOCAL_ASSET_THRESHOLD
  const injected = Number(params.get('storage-threshold'))
  return Number.isFinite(injected) && injected > 0 ? injected : LOCAL_ASSET_THRESHOLD
}
export function isLargeLocalAsset(byteSize: number): boolean { return byteSize >= LOCAL_ASSET_THRESHOLD }
export function registerLocalBlobUrl(key: string, blob: Blob): string { return registerObjectUrl(key, blob) }
export async function resolveLocalAssetBlob(key: string): Promise<Blob | undefined> { return defaultStore.getBlob(key) }

function registerObjectUrl(key: string, blob: Blob): string {
  const url = URL.createObjectURL(blob)
  registerLocalAssetUrl(key, url)
  return url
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

export function formatAssetCacheMegabytes(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024)
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

export function localAssetStorageErrorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : 'IndexedDB operation failed'
}
