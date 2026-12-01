/**
 * TEX-01 应用编排测试。
 *
 * 贴图应用是唯一会写文档的动作，因此每条失败分支都必须证明"文档没被写"。
 */

import { describe, expect, it, vi } from 'vitest'

import type { TextureDraftDefinition } from '../../src/core/index.js'
import type { AssetResult, ImageProcessor } from '../../src/processor/index.js'
import {
  applyTextureDraft,
  createTextureEntry,
  toProcessorGeometry,
  type TextureApplyHost,
} from '../../src/react/texture/texture-apply.js'
import {
  initialTextureSessionState,
  textureSessionReducer,
  type TextureSessionIdentity,
} from '../../src/react/texture/texture-session.js'

const ASSET = { blob: new Blob(['x']), width: 64, height: 32, mimeType: 'image/png' }

const IDENTITY: TextureSessionIdentity = {
  documentId: 'doc-1',
  layerId: 'layer-1',
  sourceAssetId: 'subject',
  sourceRevision: 'subject-rev',
  textureAssetId: 'texture',
  textureRevision: 'texture-rev',
  baseRevision: '5',
}

function draft(overrides: Partial<TextureDraftDefinition> = {}): TextureDraftDefinition {
  return {
    layerId: 'layer-1',
    sourceAssetId: 'subject',
    sourceRevision: 'subject-rev',
    textureAssetId: 'texture',
    textureRevision: 'texture-rev',
    textureSize: { width: 64, height: 32 },
    bounds: { x: 0, y: 0, width: 64, height: 32 },
    projection: 'plane',
    plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 },
    opacity: 1,
    blendMode: 'normal',
    baseRevision: '5',
    textureRevisionNumber: 0,
    algorithmVersion: 1,
    ...overrides,
  }
}

function started(definition = draft()) {
  return textureSessionReducer(initialTextureSessionState, { type: 'begin', identity: IDENTITY, draft: definition })
}

function moved() {
  return textureSessionReducer(started(), { type: 'setOpacity', opacity: 0.5 })
}

function host(overrides: Partial<TextureApplyHost> & { revision?: number } = {}) {
  let revision = overrides.revision ?? 5
  const commit = vi.fn(async () => { revision += 1 })
  return {
    currentRevision: () => revision,
    readAsset: async () => ASSET,
    commit,
    ...overrides,
  } as TextureApplyHost & { commit: ReturnType<typeof vi.fn> }
}

function processor(result: AssetResult | Error = {
  assetId: 'textured',
  blob: new Blob(['y']),
  width: 64,
  height: 32,
  mimeType: 'image/png',
}): ImageProcessor {
  return {
    version: 'test',
    capabilities: new Set(),
    initialize: async () => {},
    rasterize: async () => { throw new Error('unused') },
    applyFilter: async () => { throw new Error('unused') },
    previewChannel: async () => { throw new Error('unused') },
    applyMask: async () => { throw new Error('unused') },
    combineMasks: async () => { throw new Error('unused') },
    refineMask: async () => { throw new Error('unused') },
    textureComposite: async () => {
      if (result instanceof Error) throw result
      return result
    },
  } as unknown as ImageProcessor
}

describe('applyTextureDraft — success', () => {
  it('commits exactly once', async () => {
    const target = host()
    expect(await applyTextureDraft(moved(), processor(), target)).toEqual({ ok: true })
    expect(target.commit).toHaveBeenCalledTimes(1)
    expect(target.commit.mock.calls[0]![0]).toBe('layer-1')
  })
})

describe('applyTextureDraft — refuses without writing', () => {
  it('refuses when the session is not editing', async () => {
    const target = host()
    expect(await applyTextureDraft(initialTextureSessionState, processor(), target)).toEqual({ ok: false, reason: 'inactive' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses when the document moved past the draft baseline', async () => {
    const target = host({ revision: 9 })
    expect(await applyTextureDraft(moved(), processor(), target)).toEqual({ ok: false, reason: 'staleRevision' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses when the texture asset changed underneath the draft', async () => {
    const stale = { ...draft(), textureAssetId: 'other' }
    const target = host()
    expect(await applyTextureDraft(started(stale), processor(), target)).toEqual({ ok: false, reason: 'targetChanged' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('refuses without a processor or without texture support', async () => {
    const target = host()
    expect(await applyTextureDraft(moved(), undefined, target)).toEqual({ ok: false, reason: 'unsupported' })

    const withoutTexture = processor()
    delete (withoutTexture as { textureComposite?: unknown }).textureComposite
    expect(await applyTextureDraft(moved(), withoutTexture, target)).toEqual({ ok: false, reason: 'unsupported' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('reports a missing texture asset separately from a missing subject', async () => {
    const target = host({
      readAsset: async (assetId: string) => (assetId === 'subject' ? ASSET : undefined),
    })
    expect(await applyTextureDraft(moved(), processor(), target)).toEqual({ ok: false, reason: 'missingTexture' })
    expect(target.commit).not.toHaveBeenCalled()
  })

  it('keeps the draft and reports the processor error', async () => {
    const target = host()
    const outcome = await applyTextureDraft(
      moved(),
      processor(new Error('[DEGENERATE_QUAD] quad is self-intersecting')),
      target,
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toBe('processorFailed')
    expect(outcome.message).toContain('DEGENERATE_QUAD')
    expect(target.commit).not.toHaveBeenCalled()
  })
})

describe('toProcessorGeometry', () => {
  it('translates plane definitions', () => {
    expect(toProcessorGeometry(draft())).toEqual({
      mode: 'plane',
      plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 },
    })
  })

  it('translates quad definitions', () => {
    const quad = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 10, y: 0 },
      bottomRight: { x: 10, y: 10 },
      bottomLeft: { x: 0, y: 10 },
    }
    expect(toProcessorGeometry(draft({ projection: 'quad', plane: undefined, quad }))).toEqual({ mode: 'quad', quad })
  })

  it('returns undefined when the required parameters are missing', () => {
    expect(toProcessorGeometry(draft({ plane: undefined }))).toBeUndefined()
    expect(toProcessorGeometry(draft({ projection: 'quad', plane: undefined }))).toBeUndefined()
  })
})

describe('createTextureEntry', () => {
  function document(overrides: {
    mimeType?: string
    width?: number
    height?: number
    locked?: boolean
    type?: string
  } = {}) {
    return {
      id: 'doc-1',
      metadata: { revision: 5 },
      assets: {
        subject: {
          width: overrides.width ?? 200,
          height: overrides.height ?? 100,
          mimeType: overrides.mimeType ?? 'image/png',
          checksum: 'subject-rev',
        },
      },
      layers: {
        'layer-1': { type: overrides.type ?? 'image', locked: overrides.locked ?? false, assetId: 'subject' },
      },
    }
  }

  const texture = { assetId: 'texture', revision: 'texture-rev', width: 100, height: 100 }

  it('builds a plane draft that covers the whole layer by default', () => {
    const entry = createTextureEntry(document(), 'layer-1', texture)
    expect(entry.ok).toBe(true)
    if (!entry.ok) return
    expect(entry.draft.projection).toBe('plane')
    // 200×100 图层铺满 100×100 纹理 ⇒ scale 2×1。
    expect(entry.draft.plane!.scale).toEqual({ x: 2, y: 1 })
    expect(entry.identity.baseRevision).toBe('5')
  })

  it('rejects a locked layer', () => {
    expect(createTextureEntry(document({ locked: true }), 'layer-1', texture)).toEqual({ ok: false, reason: 'locked' })
  })

  it('rejects non-image layers and SVG sources', () => {
    expect(createTextureEntry(document({ type: 'text' }), 'layer-1', texture)).toEqual({ ok: false, reason: 'notImage' })
    expect(createTextureEntry(document({ mimeType: 'image/svg+xml' }), 'layer-1', texture))
      .toEqual({ ok: false, reason: 'svgSource' })
  })

  it('rejects a missing layer or asset', () => {
    expect(createTextureEntry(document(), 'nope', texture)).toEqual({ ok: false, reason: 'noLayer' })
    const withoutAsset = { ...document(), assets: {} }
    expect(createTextureEntry(withoutAsset, 'layer-1', texture)).toEqual({ ok: false, reason: 'noSourceAsset' })
  })

  it('rejects assets without dimensions', () => {
    const doc = document()
    ;(doc.assets.subject as { width?: number }).width = undefined
    expect(createTextureEntry(doc, 'layer-1', texture)).toEqual({ ok: false, reason: 'missingDimension' })
  })
})
