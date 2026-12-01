import { describe, expect, it } from 'vitest'

import { createEmptyDocument, type EditorDocument } from '../../src/core/index.js'
import { createClippingPatches, createToggleClippingPatches, createUnclipPatches, resolveToggleClippingBase, validateClippingBase } from '../../src/react/clipping/clipping-patches.js'

const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0, y: 0 } }

function layer(id: string, type: string, parentId: string | null = null, extra: Record<string, unknown> = {}) {
  return { id, type, name: id, parentId, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform, ...extra } as never
}

function fixture(): EditorDocument {
  const document = createEmptyDocument({ id: 'clip-types', name: 'Clip types', width: 10, height: 10, background: '#fff' })
  document.assets.base = { id: 'base', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 10, height: 10 } as never
  document.layers.base = layer('base', 'image', null, { assetId: 'base' })
  document.layers.clip = layer('clip', 'image', null, { assetId: 'base' })
  document.layers.clipShape = layer('clipShape', 'shape', null, { shape: 'rectangle', fill: { kind: 'solid', color: '#e02020' } })
  document.layers.clipText = layer('clipText', 'text', null, { text: 'T', fontFamily: 'sans-serif', fontSize: 12, align: 'left', fill: { kind: 'solid', color: '#000' } })
  document.layers.clipGroup = layer('clipGroup', 'group', null, { childIds: ['groupChild'] })
  document.layers.groupChild = layer('groupChild', 'shape', 'clipGroup', { shape: 'rectangle', fill: { kind: 'solid', color: '#0f0' } })
  document.layers.baseGroup = layer('baseGroup', 'group', null, { childIds: ['baseGroupShape'] })
  document.layers.baseGroupShape = layer('baseGroupShape', 'shape', 'baseGroup', { shape: 'rectangle', fill: { kind: 'solid', color: '#00f' } })
  document.layers.ancestorGroup = layer('ancestorGroup', 'group', null, { childIds: ['nestedClip'] })
  document.layers.nestedClip = layer('nestedClip', 'image', 'ancestorGroup', { assetId: 'base' })
  document.rootLayerIds = ['base', 'clip', 'clipShape', 'clipText', 'clipGroup', 'baseGroup', 'ancestorGroup']
  return document
}

describe('clipping patches', () => {
  it('allows image/shape/text/group both as clipped layer and base', () => {
    const document = fixture()
    for (const clipped of ['clip', 'clipShape', 'clipText', 'clipGroup']) {
      expect(createClippingPatches(document, clipped, 'base')).toMatchObject({ patches: [{ op: 'add', path: ['layers', clipped, 'clipping'] }] })
    }
    expect(createClippingPatches(document, 'clip', 'baseGroup')).toMatchObject({ baseLayerId: 'baseGroup', patches: [{ value: { enabled: true, baseLayerId: 'baseGroup' } }] })
    expect(createClippingPatches(document, 'clipShape', 'clipText').patches).toHaveLength(1)
  })

  it('rejects self, cycle, ancestor/descendant and missing layers', () => {
    const document = fixture()
    expect(validateClippingBase(document, 'clip', 'clip')).toBe('CLIPPING_BASE_SELF')
    expect(validateClippingBase(document, 'clip', 'missing')).toBe('CLIPPING_BASE_MISSING')
    ;(document.layers.base as unknown as { clipping: unknown }).clipping = { enabled: true, baseLayerId: 'clip' }
    expect(validateClippingBase(document, 'clip', 'base')).toBe('CLIPPING_CYCLE')
    expect(validateClippingBase(document, 'nestedClip', 'ancestorGroup')).toBe('CLIPPING_BASE_ANCESTOR')
    expect(validateClippingBase(document, 'clipGroup', 'groupChild')).toBe('CLIPPING_BASE_ANCESTOR')
  })

  it('removes clipping and toggles to the nearest visible layer below for all types', () => {
    const document = fixture()
    document.rootLayerIds = ['base', 'clip', 'clipShape', 'clipGroup']
    expect(resolveToggleClippingBase(document, 'clip')).toEqual({ baseLayerId: 'base' })
    expect(resolveToggleClippingBase(document, 'clipShape')).toEqual({ baseLayerId: 'clip' })
    expect(resolveToggleClippingBase(document, 'clipGroup')).toEqual({ baseLayerId: 'clipShape' })
    const enabled = createToggleClippingPatches(document, 'clip')
    expect(enabled.patches[0]).toMatchObject({ op: 'add', path: ['layers', 'clip', 'clipping'], value: { enabled: true, baseLayerId: 'base' } })
    ;(document.layers.clip as unknown as { clipping: { enabled: boolean; baseLayerId: string } }).clipping = { enabled: true, baseLayerId: 'base' }
    expect(createUnclipPatches(document, 'clip')).toEqual([{ op: 'remove', path: ['layers', 'clip', 'clipping'] }])
    expect(createToggleClippingPatches(document, 'clip').patches[0]).toMatchObject({ op: 'remove' })
  })

  it('disables toggle when no visible base exists', () => {
    const document = fixture()
    document.rootLayerIds = ['clip']
    expect(resolveToggleClippingBase(document, 'clip')).toEqual({ error: 'CLIPPING_BASE_NOT_FOUND' })
    expect(createToggleClippingPatches(document, 'clip')).toMatchObject({ patches: [], error: 'CLIPPING_BASE_NOT_FOUND' })
  })
})
