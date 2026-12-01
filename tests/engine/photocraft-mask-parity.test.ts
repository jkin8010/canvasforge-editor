import { describe, expect, it } from 'vitest'
import { createEmptyDocument, type BaseLayer, type EditorDocument } from '../../src/core/index.js'
import { projectPhotoCraftDocument } from '../../src/engine/index.js'

function createMaskedDocument(): EditorDocument {
  const document = createEmptyDocument({
    id: 'mask-document',
    name: 'Masks',
    width: 800,
    height: 600,
  })
  document.assets = {
    'mask-asset': {
      id: 'mask-asset',
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,mask' },
      width: 800,
      height: 600,
    },
  }
  document.rootLayerIds = ['image-1', 'shape-1', 'shape-2']
  const base = (id: string): Omit<BaseLayer, 'type'> => ({
    id,
    name: id,
    parentId: null,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'source-over' as const,
    size: { width: 300, height: 200 },
    transform: {
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      flipX: false,
      flipY: false,
      pivot: { x: 0.5, y: 0.5 },
    },
  })
  document.layers = {
    'image-1': {
      ...base('image-1'),
      type: 'image',
      assetId: 'mask-asset',
      mask: { id: 'raster-mask', assetId: 'mask-asset', inverted: true, enabled: false },
    },
    'shape-1': {
      ...base('shape-1'),
      type: 'shape',
      shape: 'rectangle',
      fill: { kind: 'solid', color: '#ff0000' },
      mask: { id: 'vector-mask', sourceLayerId: 'shape-2', inverted: false, linked: true, enabled: true },
    },
    'shape-2': {
      ...base('shape-2'),
      type: 'shape',
      shape: 'ellipse',
      visible: false,
      fill: { kind: 'solid', color: '#ffffff' },
    },
  }
  return document
}

describe('PhotoCraft mask projection', () => {
  it('preserves raster and vector mask references and flags', () => {
    const projection = projectPhotoCraftDocument(createMaskedDocument())

    expect(projection.layers['image-1']!.mask).toEqual({
      id: 'raster-mask',
      assetId: 'mask-asset',
      inverted: true,
      enabled: false,
    })
    expect(projection.layers['shape-1']!.mask).toEqual({
      id: 'vector-mask',
      sourceLayerId: 'shape-2',
      inverted: false,
      linked: true,
      enabled: true,
    })
    expect(projection.layers['shape-2']!.visible).toBe(false)
  })

  it('does not mutate canonical mask data when the projection is edited', () => {
    const document = createMaskedDocument()
    const projection = projectPhotoCraftDocument(document)
    const mask = projection.layers['shape-1']!.mask as { inverted: boolean }
    mask.inverted = true

    expect(document.layers['shape-1']!.mask?.inverted).toBe(false)
  })
})
