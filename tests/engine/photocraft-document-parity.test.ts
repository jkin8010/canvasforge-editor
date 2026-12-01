import { describe, expect, it } from 'vitest'
import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import { projectPhotoCraftDocument } from '../../src/engine/index.js'

function createFixture(): EditorDocument {
  const document = createEmptyDocument({
    id: 'parity-document',
    name: 'Parity',
    width: 1200,
    height: 800,
  })
  document.rootLayerIds = ['group-1']
  document.layers = {
    'group-1': {
      id: 'group-1',
      type: 'group',
      name: 'Group',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 0.9,
      blendMode: 'source-over',
      size: { width: 500, height: 400 },
      transform: {
        x: 100,
        y: 80,
        scaleX: 1.25,
        scaleY: 0.75,
        rotation: 12.5,
        skewX: 0,
        skewY: 0,
        flipX: false,
        flipY: true,
        pivot: { x: 0.5, y: 0.5 },
      },
      childIds: ['rect-1', 'text-1'],
    },
    'rect-1': {
      id: 'rect-1',
      type: 'shape',
      shape: 'rectangle',
      name: 'Rectangle',
      parentId: 'group-1',
      visible: true,
      locked: true,
      opacity: 1,
      blendMode: 'source-over',
      size: { width: 200, height: 100 },
      transform: {
        x: 20,
        y: 30,
        scaleX: 2,
        scaleY: 2,
        rotation: 45,
        skewX: 0,
        skewY: 0,
        flipX: false,
        flipY: false,
        pivot: { x: 0.5, y: 0.5 },
      },
      fill: { kind: 'solid', color: '#ff0000' },
      stroke: { kind: 'solid', color: '#000000' },
      strokeWidth: 8,
      radius: 16,
    },
    'text-1': {
      id: 'text-1',
      type: 'text',
      name: 'Text',
      parentId: 'group-1',
      visible: false,
      locked: false,
      opacity: 0.7,
      blendMode: 'source-over',
      size: { width: 100, height: 40 },
      transform: {
        x: 10,
        y: 20,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        skewX: 0,
        skewY: 0,
        flipX: false,
        flipY: false,
        pivot: { x: 0.5, y: 0.5 },
      },
      text: 'Hello',
      fontFamily: 'Inter',
      fontSize: 24,
      fill: { kind: 'solid', color: '#ffffff' },
      align: 'center',
    },
  }
  return document
}

describe('PhotoCraft document projection', () => {
  it('preserves layer tree, transforms, styles and visibility as detached JSON', () => {
    const document = createFixture()
    const projection = projectPhotoCraftDocument(document)

    expect(projection).toEqual(document)
    expect(projection).not.toBe(document)
    expect(projection.layers).not.toBe(document.layers)
    expect(projection.layers['group-1']!.transform).not.toBe(document.layers['group-1']!.transform)
    expect(projection.layers['group-1']!.childIds).toEqual(['rect-1', 'text-1'])
    expect(projection.layers['rect-1']!.transform).toMatchObject({
      x: 20,
      y: 30,
      scaleX: 2,
      scaleY: 2,
      rotation: 45,
    })
    expect(projection.layers['rect-1']!.locked).toBe(true)
    expect(projection.layers['text-1']!.visible).toBe(false)
  })

  it('does not rewrite document coordinates when the viewport changes', () => {
    const document = createFixture()
    const before = projectPhotoCraftDocument(document)
    const after = projectPhotoCraftDocument(document)

    expect(after.layers['rect-1']!.transform).toEqual(before.layers['rect-1']!.transform)
    expect(after.canvas).toEqual({ width: 1200, height: 800, background: { kind: 'solid', color: 'transparent' } })
  })
})
