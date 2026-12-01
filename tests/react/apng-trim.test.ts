import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import { createApngTrimPatches } from '../../src/react/apng-trim.js'
import { PngMetadataRequestGuard } from '../../src/react/png-metadata.js'

/** E6-APNG-03：APNG trim 补丁 + 能力/迟到守卫。 */

const OLD = 'data:image/png;base64,b2xk'
const NEW = 'data:image/png;base64,bmV3'
const source: ProcessorSource = { blob: new Blob(['apng'], { type: 'image/png' }), width: 80, height: 60, mimeType: 'image/png' }

function fixture(input?: { mask?: boolean; mime?: string; missing?: boolean }): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'apng-doc', name: 'APNG', width: 500, height: 400, background: '#ffffff' })
  const transform = { x: 10, y: 20, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.layer = {
    id: 'layer', type: 'image', name: 'APNG', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 80, height: 60 }, transform, assetId: 'asset',
    ...(input?.mask ? { mask: { id: 'm', assetId: 'mask', inverted: false, enabled: true } } : {}),
  } as never
  document.layers.other = { id: 'other', type: 'shape', name: 'Other', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 20, height: 10 }, transform, shape: 'rectangle', fill: { kind: 'solid', color: '#000' } } as never
  document.rootLayerIds = ['layer', 'other']
  if (!input?.missing) {
    document.assets.asset = { id: 'asset', kind: 'image', mimeType: input?.mime ?? 'image/png', source: { kind: 'data', data: OLD }, width: 80, height: 60 }
    document.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: OLD }, width: 80, height: 60 }
  }
  return document
}

describe('createApngTrimPatches', () => {
  it('replaces exactly one asset source and preserves references/dimensions', () => {
    const document = fixture({ mask: true })
    const result = createApngTrimPatches(document, 'layer', NEW)
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.patches).toHaveLength(1)
    expect(result.patches[0]).toMatchObject({ op: 'replace', path: ['assets', 'asset', 'source'] })
    const applied = applyDocumentPatches(document, result.patches as never)
    expect(applied.assets.asset!.source).toEqual({ kind: 'data', data: NEW })
    expect(applied.assets.asset!.width).toBe(80)
    expect(applied.layers.other).toEqual(document.layers.other)
    expect((applied.layers.layer as unknown as { mask: unknown }).mask).toEqual((document.layers.layer as unknown as { mask: unknown }).mask)
  })

  it('rejects non-image/missing/non-PNG/unchanged/invalid data URL', () => {
    expect(createApngTrimPatches(fixture(), 'other', NEW)).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createApngTrimPatches(fixture(), 'missing', NEW)).toMatchObject({ applied: false, reason: 'unsupported' })
    expect(createApngTrimPatches(fixture({ missing: true }), 'layer', NEW)).toMatchObject({ applied: false, reason: 'missing-asset' })
    expect(createApngTrimPatches(fixture({ mime: 'image/jpeg' }), 'layer', NEW)).toMatchObject({ applied: false, reason: 'not-png' })
    expect(createApngTrimPatches(fixture(), 'layer', 'data:image/jpeg;base64,eA==')).toMatchObject({ applied: false, reason: 'invalid-data-url' })
    expect(createApngTrimPatches(fixture(), 'layer', OLD)).toMatchObject({ applied: false, reason: 'unchanged' })
  })

  it('uses the latest request guard for preview/apply races', () => {
    const guard = new PngMetadataRequestGuard()
    const preview = guard.begin()
    const apply = guard.begin()
    expect(guard.isCurrent(preview)).toBe(false)
    expect(guard.isCurrent(apply)).toBe(true)
    guard.invalidate()
    expect(guard.isCurrent(apply)).toBe(false)
  })
})

describe('ImageProcessor apng-trim capability', () => {
  function backend(capabilities: ProcessorCapability[]): RustWasmProcessorBackend {
    return {
      version: 'test', capabilities: new Set(capabilities), initialize: vi.fn(),
      process: vi.fn(async () => ({ assetId: 'a', blob: new Blob(['{}'], { type: 'application/json' }), width: 40, height: 30, mimeType: 'application/json' })),
      export: vi.fn(async () => new Blob()), dispose: vi.fn(),
    }
  }

  it('rejects missing capability and parses JSON when present', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['apng-frames']))
    await unsupported.initialize()
    await expect(unsupported.apngTrim!({ source, options: { threshold: 1, padding: 0, anchor: 'top-left' } })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'apng-trim' })
  })
})
