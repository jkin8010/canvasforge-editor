import { describe, expect, it } from 'vitest'
import { createEmptyDocument } from '../../src/core/index.js'
import type {
  ExternalAssetSource,
  ImageLayer,
} from '../../src/core/index.js'

describe('createEmptyDocument', () => {
  it('creates a versioned engine-independent document', () => {
    const document = createEmptyDocument({
      id: 'doc-1',
      name: 'Untitled',
      width: 1280,
      height: 720,
      background: '#ffffff',
      now: '2026-07-14T02:00:00.000Z',
    })

    expect(document).toMatchObject({
      schemaVersion: 1,
      id: 'doc-1',
      metadata: {
        name: 'Untitled',
        createdAt: '2026-07-14T02:00:00.000Z',
        updatedAt: '2026-07-14T02:00:00.000Z',
      },
      canvas: {
        width: 1280,
        height: 720,
        background: { kind: 'solid', color: '#ffffff' },
      },
      rootLayerIds: [],
      layers: {},
      assets: {},
      guides: [],
    })
    expect(document).not.toHaveProperty('engine')
    expect(document).not.toHaveProperty('snapshot')
  })

  it('uses a transparent background by default', () => {
    const document = createEmptyDocument({
      id: 'doc-2',
      name: 'Transparent',
      width: 640,
      height: 480,
    })

    expect(document.canvas.background).toEqual({
      kind: 'solid',
      color: 'transparent',
    })
  })

  it('represents external image assets without engine-native fields', () => {
    const source: ExternalAssetSource = {
      kind: 'external',
      url: 'https://example.com/image.png',
    }
    const layer: ImageLayer = {
      id: 'image-1',
      type: 'image',
      name: 'Image',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      size: { width: 640, height: 480 },
      transform: {
        x: 320,
        y: 240,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        skewX: 0,
        skewY: 0,
        flipX: false,
        flipY: false,
        pivot: { x: 0.5, y: 0.5 },
      },
      assetId: 'asset:image-1',
    }

    expect(source.url).toBe('https://example.com/image.png')
    expect(layer.size).toEqual({ width: 640, height: 480 })
    expect(layer.transform.pivot).toEqual({ x: 0.5, y: 0.5 })
    expect(layer).not.toHaveProperty('nativeObject')
  })

  it.each([
    { width: 0, height: 720 },
    { width: 1280, height: -1 },
  ])('rejects invalid dimensions $width × $height', ({ width, height }) => {
    expect(() => createEmptyDocument({
      id: 'doc-invalid',
      name: 'Invalid',
      width,
      height,
    })).toThrow('Canvas dimensions must be positive')
  })
})
