import { describe, expect, it } from 'vitest'

import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import { createEmptyDocument } from '../../src/core/index.js'
import { createApngFrameLayerPatches, framePngDataUrl, safeApngFrameFileName } from '../../src/react/apng-frame.js'

/** VIDEO-03：帧文件名/图层补丁。 */
describe('APNG frame actions', () => {
  it('builds safe frame PNG file names', () => {
    expect(safeApngFrameFileName('APNG · frames', 2)).toBe('APNG · frames-frame-2.png')
    expect(safeApngFrameFileName('bad/name:*?', 0)).toBe('bad-name----frame-0.png')
    expect(safeApngFrameFileName('   ', 3)).toBe('animation-frame-3.png')
    expect(safeApngFrameFileName('already.png', 1)).toBe('already-frame-1.png')
    expect(framePngDataUrl('QUJD')).toBe('data:image/png;base64,QUJD')
  })

  it('adds one asset + layer + root entry without touching the original APNG asset', () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 48, background: '#fff' })
    document.rootLayerIds = ['apng-layer']
    document.layers['apng-layer'] = { id: 'apng-layer', type: 'image', name: 'APNG · frames', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 64, height: 48 }, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }, assetId: 'apng-asset' } as never
    document.assets['apng-asset'] = { id: 'apng-asset', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,APNG' }, width: 64, height: 48 } as never
    const originalAsset = document.assets['apng-asset']
    const patches = createApngFrameLayerPatches(document, { layerName: 'APNG · frames', frameIndex: 2, pngBase64: 'QUJD', width: 64, height: 48, layerId: 'new-layer', assetId: 'new-asset' })
    expect(patches).toHaveLength(3)
    const applied = applyDocumentPatches(document, patches as never)
    expect(applied.layers['new-layer']).toMatchObject({ type: 'image', name: 'APNG · frames frame 3', size: { width: 64, height: 48 }, assetId: 'new-asset' })
    const transform = (applied.layers['new-layer'] as unknown as { transform: { x: number; y: number; scaleX: number } }).transform
    expect(transform).toMatchObject({ x: 0, y: 0, scaleX: 1 })
    expect(applied.assets['new-asset']).toMatchObject({ mimeType: 'image/png', width: 64, height: 48 })
    expect(applied.assets['apng-asset']).toEqual(originalAsset)
    expect(applied.layers['apng-layer']).toEqual(document.layers['apng-layer'])
    expect(applied.rootLayerIds).toEqual(['apng-layer', 'new-layer'])
  })
})
