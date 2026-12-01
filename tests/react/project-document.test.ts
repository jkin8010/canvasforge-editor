import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import type { CanvasforgeUnpackSuccess } from '../../src/core/project-io/types.js'
import {
  ProjectDirtyTracker,
  applyUnpackedProject,
  applyUnpackedProject as applyProject,
  base64ToBytes,
  buildPackRequest,
  decodeDataUrlAsset,
  projectErrorNoticeKey,
} from '../../src/react/project/project-document.js'

/** E4-CANVASFORGE-02：文档 ↔ PackRequest / Unpack 结果 / dirty / 错误映射。 */

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`

function projectDocument(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'doc', name: 'My Project', width: 100, height: 80, background: '#ffffff' })
  document.assets.original = {
    id: 'original',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: PNG_DATA_URL },
    width: 100,
    height: 80,
  }
  document.assets.mask = {
    id: 'mask',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: PNG_DATA_URL },
    width: 100,
    height: 80,
  }
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.layer = {
    id: 'layer', type: 'image', name: 'Layer', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 100, height: 80 }, transform, assetId: 'original',
    mask: { id: 'layer-mask', assetId: 'mask', inverted: false, enabled: true },
  } as never
  document.rootLayerIds = ['layer']
  document.metadata.revision = 42
  return document
}

describe('buildPackRequest', () => {
  it('encodes data URL assets, derives mask kind/path, preview revision and timestamps', () => {
    const document = projectDocument()
    const now = new Date('2026-10-23T12:00:00.000Z')
    const result = buildPackRequest(document, {
      manifest: { unknownManifest: { kept: true }, previewSourceRevision: 7 },
      pluginData: { 'acme.plugin': { dataSchemaVersion: 4, pluginVersion: '1.0.0' } },
      extensions: { 'acme.optional': { critical: false } },
      createdAt: '2026-10-01T00:00:00Z',
    }, base64ToBytes(PNG_BASE64), now)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const request = result.request
    expect(request.manifest).toMatchObject({
      format: 'canvasforge',
      containerVersion: 1,
      documentSchemaVersion: 1,
      document: 'document.json',
      // Q20：保存时把 revision 从 42 递增到 43，manifest 与 document.json 共用这个快照值。
      previewSourceRevision: 43,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-23T12:00:00.000Z',
      generator: '@canvasforge/editor',
      unknownManifest: { kept: true },
    })
    expect(request.document).toMatchObject({ documentSchemaVersion: 1, id: 'doc' })
    // Q20：document.json 与 manifest.previewSourceRevision 必须是同一个 revision。
    expect((request.document as { metadata: { revision: number } }).metadata.revision).toBe(43)
    expect(request.pluginData).toEqual({ 'acme.plugin': { dataSchemaVersion: 4, pluginVersion: '1.0.0' } })
    expect(request.extensions).toEqual({ 'acme.optional': { critical: false } })
    expect(request.preview).toEqual({ bytesBase64: PNG_BASE64, mimeType: 'image/png' })
    const assets = request.assets ?? []
    expect(assets).toHaveLength(2)
    const original = assets.find((asset) => asset.id === 'original')!
    const mask = assets.find((asset) => asset.id === 'mask')!
    expect(original).toMatchObject({ kind: 'original', path: 'assets/original/original.png', mimeType: 'image/png', bytesBase64: PNG_BASE64 })
    expect(mask).toMatchObject({ kind: 'mask', path: 'assets/mask/mask.png' })
    expect(result.notices).toEqual([])
  })

  it('fails the save instead of writing an untrusted revision (Q20)', () => {
    // Q20 冻结前：revision 非法时省略 previewSourceRevision 并发警告，仍写出文档。
    // Q20 冻结后：revision 是文档与预览的共同快照基础，非法值必须 fail closed ——
    // 静默写出一份"没有可信版本号"的工程，会让乐观并发与 stale 判定全部失效。
    const document = projectDocument()
    ;(document.metadata as { revision?: unknown }).revision = Number.NaN
    const result = buildPackRequest(document, undefined, undefined, new Date('2026-10-23T12:00:00Z'))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('INVALID_REVISION')
  })

  it('rejects external and malformed assets instead of silently dropping them', () => {
    const external = projectDocument()
    external.assets.external = {
      id: 'external', kind: 'image', mimeType: 'image/png',
      source: { kind: 'external', url: 'https://example.test/x.png' },
    } as never
    const rejected = buildPackRequest(external, undefined, undefined)
    expect(rejected).toEqual(expect.objectContaining({ ok: false, code: 'EXTERNAL_ASSET_UNSUPPORTED' }))

    const malformed = projectDocument()
    malformed.assets.broken = {
      id: 'broken', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,!!!' },
    } as never
    expect(buildPackRequest(malformed, undefined, undefined)).toEqual(expect.objectContaining({ ok: false, code: 'INVALID_ASSET' }))
  })

  it('decodes base64 and percent-encoded data URLs', () => {
    const svg = decodeDataUrlAsset({ kind: 'data', data: 'data:image/svg+xml,%3Csvg%3E%3C/svg%3E' })
    expect(svg.ok).toBe(true)
    if (svg.ok) expect(new TextDecoder().decode(svg.decoded.bytes)).toBe('<svg></svg>')
    const png = decodeDataUrlAsset({ kind: 'data', data: PNG_DATA_URL })
    expect(png.ok).toBe(true)
    if (png.ok) expect(png.decoded.bytes.length).toBeGreaterThan(0)
  })
})

function unpackedResult(): CanvasforgeUnpackSuccess {
  return {
    ok: true,
    manifest: {
      format: 'canvasforge', containerVersion: 1, documentSchemaVersion: 1,
      createdAt: '2026-10-01T00:00:00Z',
      extensions: { 'acme.optional': { critical: false } },
      unknownManifest: { kept: true },
    },
    document: {
      documentSchemaVersion: 1,
      id: 'loaded',
      name: 'Loaded',
      canvas: { width: 100, height: 80, background: { kind: 'solid', color: '#ffffff' } },
      metadata: { revision: 9 },
      assets: {},
      layers: {},
      rootLayerIds: [],
    },
    documentSchemaVersion: 1,
    assets: [
      { id: 'original', kind: 'original', path: 'assets/original/original.png', mimeType: 'image/png', byteSize: 1, width: 100, height: 80, bytesBase64: PNG_BASE64, state: 'ok' },
      { id: 'mask', kind: 'mask', path: 'assets/mask/mask.png', mimeType: 'image/png', byteSize: 1, width: 100, height: 80, bytesBase64: PNG_BASE64, state: 'ok' },
    ],
    pluginData: { 'acme.plugin': { dataSchemaVersion: 3, pluginVersion: '2.0.0', blobs: [{ path: 'data.bin', bytesBase64: 'AA==' }] } },
    metadata: {},
    preview: { bytesBase64: PNG_BASE64, mimeType: 'image/png', stale: false },
    diagnostics: [{ code: 'MISSING_ASSET', category: 'resource', severity: 'error', recoverable: true, message: 'missing', assetId: 'gone' }],
    migrations: [{ from: 0, to: 1 }],
    recovery: { mode: 'partial', opened: true, editable: true, writable: false, usableAssets: ['original', 'mask'], blockedAssets: ['gone'] },
  }
}

describe('applyUnpackedProject', () => {
  it('rebuilds assets as data URLs, preserves mask relations/extras and maps notices', () => {
    const result = applyProject(unpackedResult())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.document.id).toBe('loaded')
    expect(result.document.assets.original).toMatchObject({
      id: 'original', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: PNG_DATA_URL },
    })
    expect(result.document.assets.mask).toBeDefined()
    expect(result.extras).toMatchObject({
      manifest: expect.objectContaining({ unknownManifest: { kept: true } }),
      pluginData: expect.objectContaining({ 'acme.plugin': expect.objectContaining({ dataSchemaVersion: 3 }) }),
      extensions: { 'acme.optional': { critical: false } },
      createdAt: '2026-10-01T00:00:00Z',
    })
    expect(result.preview?.bytesBase64).toBe(PNG_BASE64)
    expect(result.notices.map((notice) => notice.code)).toEqual(expect.arrayContaining(['MIGRATION_APPLIED', 'MISSING_ASSET']))
  })

  it('rejects unpacked results without a document object', () => {
    const invalid = { ...unpackedResult(), document: undefined as never }
    expect(applyUnpackedProject(invalid)).toEqual(expect.objectContaining({ ok: false, code: 'INVALID_DOCUMENT' }))
  })
})

describe('dirty/error helpers', () => {
  it('tracks edits/save/load', () => {
    const dirty = new ProjectDirtyTracker()
    expect(dirty.isDirty).toBe(false)
    dirty.markEdited()
    expect(dirty.isDirty).toBe(true)
    dirty.markSaved()
    expect(dirty.isDirty).toBe(false)
    dirty.markEdited()
    dirty.markLoaded()
    expect(dirty.isDirty).toBe(false)
  })

  it('maps structured codes to localized notice keys', () => {
    expect(projectErrorNoticeKey('FUTURE_CONTAINER_VERSION')).toBe('editor.project.error.FUTURE_CONTAINER_VERSION')
    expect(projectErrorNoticeKey('CODEC_UNAVAILABLE')).toBe('editor.project.error.CODEC_UNAVAILABLE')
    expect(projectErrorNoticeKey('SOMETHING_ELSE')).toBe('editor.project.error.unknown')
  })
})
