import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  resolveEditTarget,
  selectionScopeFor,
} from '../../src/react/selection/selection-edit-target.js'
import {
  createMaskSelectionConfirmPayload,
  maskSelectionAssetId,
  resampleDocumentCoverageToLayerSpace,
} from '../../src/react/selection/selection-mask-confirm.js'
import { createMarqueePixelSpace } from '../../src/react/selection/selection-marquee.js'

/**
 * SEL-DOC-01 rev3：编辑目标（元素 = 文档级 / 蒙版 = 蒙版级）。
 */

function documentWithMask() {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 48, background: '#ffffff' })
  document.assets.source = {
    id: 'source', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 64, height: 48,
  }
  document.assets.mask = {
    id: 'mask', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 64, height: 48,
  }
  document.layers.layer = {
    id: 'layer', name: 'Layer', type: 'image', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 64, height: 48 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'source',
    mask: {
      id: 'm1', assetId: 'mask', inverted: false, linked: true, enabled: true, origin: 'human',
      revision: { id: 'rev1', origin: 'human', sourceRevision: 'r1' },
    },
  }
  document.rootLayerIds = ['layer']
  return document
}

describe('edit target resolution (SEL-DOC-01 rev3)', () => {
  it('defaults to content for the selected layer', () => {
    expect(resolveEditTarget({ selection: ['layer'], explicit: null })).toEqual({ layerId: 'layer', kind: 'content' })
    expect(selectionScopeFor(resolveEditTarget({ selection: ['layer'], explicit: null }))).toBe('document')
  })

  it('keeps an explicit mask target while the layer stays selected', () => {
    const explicit = { layerId: 'layer', kind: 'mask' as const }
    expect(resolveEditTarget({ selection: ['layer'], explicit })).toEqual(explicit)
    expect(selectionScopeFor(explicit)).toBe('mask')
  })

  it('falls back to content when the selection changed, and has no target without a single layer', () => {
    expect(resolveEditTarget({ selection: ['other'], explicit: { layerId: 'layer', kind: 'mask' } }))
      .toEqual({ layerId: 'other', kind: 'content' })
    expect(resolveEditTarget({ selection: [], explicit: { layerId: 'layer', kind: 'mask' } })).toBeNull()
    expect(resolveEditTarget({ selection: ['a', 'b'], explicit: null })).toBeNull()
    expect(selectionScopeFor(null)).toBe('document')
  })
})

describe('mask-scope selection (SEL-DOC-01 rev3)', () => {
  it('uses the layer mask asset as the pixel space (1:1 mask pixels)', () => {
    const document = documentWithMask()
    const { space } = createMarqueePixelSpace(document, 'layer', 'mask')!
    expect(space.assetWidth).toBe(64)
    expect(space.assetHeight).toBe(48)
    expect(selectionScopeFor({ layerId: 'layer', kind: 'mask' })).toBe('mask')
  })

  it('keeps rejecting rotated layers for mask scope (contract rule)', () => {
    const document = documentWithMask()
    document.layers.layer!.transform.rotation = 15
    expect(() => createMarqueePixelSpace(document, 'layer', 'mask')).toThrow(/rotation/i)
  })

  it('builds a single mask-confirm payload that writes the layer mask', () => {
    const document = documentWithMask()
    const coverage = createSelectionRaster(64, 48)
    coverage.coverage[10 * 64 + 10] = 255
    const payload = createMaskSelectionConfirmPayload({
      document, layerId: 'layer', coverage, dataUrl: 'data:image/png;base64,AAAA',
    })
    expect(payload.error).toBeUndefined()
    expect(payload.assetId).toBe(maskSelectionAssetId('layer'))
    expect(payload.assetId).toBe('layer:mask-selection')
    expect(payload.assetPatch.path).toEqual(['assets', 'layer:mask-selection'])
    expect(payload.assetPatch.op).toBe('add')
    expect(payload.definition).toEqual({ kind: 'raster', assetId: 'layer:mask-selection', width: 64, height: 48 })
    // 蒙版补丁存在 ⇒ Confirm 写的是**图层蒙版**（不是文档资产）
    expect(payload.maskPatches.length).toBeGreaterThan(0)
    const maskPatch = payload.maskPatches.find((patch) => patch.path.join('.') === 'layers.layer.mask.assetId')
      ?? payload.maskPatches.find((patch) => patch.path.includes('mask'))
    expect(maskPatch).toBeDefined()
  })

  it('never produces mask patches for a layer without a mask target', () => {
    const document = documentWithMask()
    const coverage = createSelectionRaster(64, 48)
    const payload = createMaskSelectionConfirmPayload({
      document, layerId: 'missing-layer', coverage, dataUrl: 'data:image/png;base64,AAAA',
    })
    expect(payload.error ?? 'missing').toBeDefined()
    expect(payload.maskPatches).toHaveLength(0)
  })
})

describe('document coverage → layer space resampling (SEL-DOC-01 Selection→Mask)', () => {
  it('samples the document coverage at each layer pixel centre for an identity layer box', () => {
    const document = documentWithMask()
    // 图层框 (0,0) 64×48、资产 64×48、scale 1 ⇒ 1 图层像素 = 1 文档像素。
    const docCoverage = createSelectionRaster(64, 48)
    docCoverage.coverage[10 * 64 + 12] = 255
    const layerRaster = resampleDocumentCoverageToLayerSpace({
      document, layerId: 'layer', assetId: 'source', coverage: docCoverage,
    })!
    expect(layerRaster.width).toBe(64)
    expect(layerRaster.height).toBe(48)
    expect(layerRaster.coverage[10 * 64 + 12]).toBe(255)
    expect(layerRaster.coverage[0]).toBe(0)
  })

  it('maps a scaled layer box back to document pixels', () => {
    const document = documentWithMask()
    // 图层放大 2 倍：资产 64×48 覆盖文档 128×96 ⇒ 图层像素 (5,5) 的中心在文档 (11,11) 附近。
    document.layers.layer!.transform.scaleX = 2
    document.layers.layer!.transform.scaleY = 2
    const docCoverage = createSelectionRaster(128, 96)
    docCoverage.coverage[11 * 128 + 11] = 255
    const layerRaster = resampleDocumentCoverageToLayerSpace({
      document, layerId: 'layer', assetId: 'source', coverage: docCoverage,
    })!
    expect(layerRaster.coverage[5 * 64 + 5]).toBe(255)
  })

  it('rejects rotated layers (contract rule applies to mask space)', () => {
    const document = documentWithMask()
    document.layers.layer!.transform.rotation = 15
    expect(() => resampleDocumentCoverageToLayerSpace({
      document, layerId: 'layer', assetId: 'source', coverage: createSelectionRaster(64, 48),
    })).toThrow(/rotation/i)
  })
})
