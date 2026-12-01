import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import {
  createFillPatches,
  createSolidColorDataUrl,
  isValidSolidColorDataUrl,
  normalizeFillColor,
} from '../../src/react/fill/fill-document.js'
import { documentSelectionAssetId } from '../../src/react/selection/selection-document-space.js'

/** CUT-07-FILL-01：前景/背景填充的纯文档补丁。 */

const COLOR_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function fillFixture(withSelection: boolean): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'fill-doc', name: 'Fill', width: 100, height: 80, background: '#ffffff' })
  document.assets.existing = {
    id: 'existing',
    kind: 'image',
    mimeType: 'image/png',
    source: { kind: 'data', data: COLOR_DATA_URL },
    width: 100,
    height: 80,
  }
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.existing = {
    id: 'existing', type: 'image', name: 'Existing', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 100, height: 80 }, transform, assetId: 'existing',
  } as never
  document.rootLayerIds = ['existing']
  if (withSelection) {
    const selectionId = documentSelectionAssetId(document.id)
    document.assets[selectionId] = {
      id: selectionId,
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: COLOR_DATA_URL },
      width: 100,
      height: 80,
    }
  }
  return document
}

describe('fill colour helpers', () => {
  it('validates and normalizes CSS colours and PNG data URLs', () => {
    expect(normalizeFillColor('#fff')).toBe('#ffffff')
    expect(normalizeFillColor('#FF0000')).toBe('#ff0000')
    expect(normalizeFillColor('rgb(0, 128, 255)')).toBe('#0080ff')
    expect(normalizeFillColor('rgba(255, 0, 0, 0.5)')).toBe('#ff0000')
    expect(normalizeFillColor('red')).toBe('#ff0000')
    expect(normalizeFillColor('not-a-color')).toBeNull()
    expect(normalizeFillColor('#12')).toBeNull()
    expect(isValidSolidColorDataUrl(COLOR_DATA_URL)).toBe(true)
    expect(isValidSolidColorDataUrl('data:image/svg+xml;base64,AAAA')).toBe(false)
    expect(isValidSolidColorDataUrl('')).toBe(false)
    // 纯函数在无 DOM 的 Node 测试环境中不能生成 canvas data URL。
    expect(createSolidColorDataUrl('#ff0000', 100, 80)).toBeNull()
  })
})

describe('createFillPatches', () => {
  it('builds one patch set with a masked foreground layer on top', () => {
    const document = fillFixture(true)
    const before = JSON.parse(JSON.stringify(document)) as typeof document
    const result = createFillPatches(document, {
      color: '#ff0000', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'fill-layer', selectionActive: true, selectionSnapshot: { dataUrl: COLOR_DATA_URL, width: 100, height: 80 },
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.layerId).toBe('fill-layer')
    // 蒙版必须引用**快照**资产，而不是可被后续选区替换的共享资产。
    expect(result.selectionAssetId).toBe('fill:fill-layer:mask')
    expect(result.patches).toHaveLength(4)
    const ops = result.patches.map((patch) => `${patch.op}:${patch.path.join('.')}`)
    expect(ops).toEqual([
      'add:assets.fill:fill-layer',
      'add:assets.fill:fill-layer:mask',
      'add:layers.fill-layer',
      'replace:rootLayerIds',
    ])
    const applied = applyDocumentPatches(document, result.patches)
    const layer = applied.layers['fill-layer']!
    expect(layer.type).toBe('image')
    expect(layer.size).toEqual({ width: 100, height: 80 })
    expect(layer.opacity).toBe(1)
    expect(layer.blendMode).toBe('source-over')
    expect(layer.transform).toMatchObject({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 })
    expect(layer.mask).toMatchObject({
      assetId: 'fill:fill-layer:mask',
      enabled: true,
      mode: 'luminance',
    })
    expect(applied.assets['fill:fill-layer:mask']).toMatchObject({
      kind: 'image', mimeType: 'image/png', width: 100, height: 80,
    })
    expect(applied.assets['fill:fill-layer']).toMatchObject({
      kind: 'image', mimeType: 'image/png', width: 100, height: 80,
      source: { kind: 'data', data: COLOR_DATA_URL },
    })
    expect(applied.rootLayerIds).toEqual(['existing', 'fill-layer'])
    // 其它图层/资产逐字节不变。
    expect(applied.layers.existing).toEqual(before.layers.existing)
    expect(applied.assets.existing).toEqual(before.assets.existing)
  })

  it('sizes a selection fill layer and its mask to the coverage bounds', () => {
    const document = fillFixture(true)
    const result = createFillPatches(document, {
      color: '#ff0000', paintDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'bounds-layer',
      selectionActive: true,
      selectionSnapshot: { dataUrl: COLOR_DATA_URL, width: 30, height: 40 },
      bounds: { x: 10, y: 20, width: 30, height: 40 },
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    const applied = applyDocumentPatches(document, result.patches)
    expect(applied.layers['bounds-layer']).toMatchObject({
      size: { width: 30, height: 40 },
      transform: { x: 10, y: 20 },
      mask: { assetId: 'fill:bounds-layer:mask' },
    })
    expect(applied.assets['fill:bounds-layer']).toMatchObject({ width: 30, height: 40 })
    expect(applied.assets['fill:bounds-layer:mask']).toMatchObject({ width: 30, height: 40 })
    expect(createFillPatches(document, {
      color: '#ff0000', paintDataUrl: COLOR_DATA_URL, placement: 'foreground', selectionActive: true,
      selectionSnapshot: { dataUrl: COLOR_DATA_URL, width: 100, height: 80 },
      bounds: { x: 10, y: 20, width: 30, height: 40 },
    })).toEqual({ applied: false, reason: 'no-selection-asset' })
  })

  it('accepts a gradient PNG as paintDataUrl while preserving selection semantics', () => {
    const document = fillFixture(true)
    const gradient = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const result = createFillPatches(document, {
      color: '#ff0000', paintDataUrl: gradient, placement: 'foreground', layerId: 'gradient-layer', selectionActive: true, selectionSnapshot: { dataUrl: COLOR_DATA_URL, width: 100, height: 80 },
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    const applied = applyDocumentPatches(document, result.patches)
    expect(applied.assets['fill:gradient-layer']).toMatchObject({ source: { kind: 'data', data: gradient } })
    expect(applied.layers['gradient-layer']!.mask).toMatchObject({ assetId: 'fill:gradient-layer:mask' })
    expect(createFillPatches(document, { color: '#ff0000', paintDataUrl: 'data:image/svg+xml;base64,AAAA', placement: 'foreground', selectionActive: false })).toEqual({ applied: false, reason: 'invalid' })
  })

  it('puts a background fill first in rootLayerIds (bottom) without a mask when no selection exists', () => {
    const document = fillFixture(false)
    const result = createFillPatches(document, {
      color: '#00ff00', colorDataUrl: COLOR_DATA_URL, placement: 'background', layerId: 'bg-layer', selectionActive: false,
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.selectionAssetId).toBeUndefined()
    const applied = applyDocumentPatches(document, result.patches)
    expect(applied.layers['bg-layer']!.mask).toBeUndefined()
    expect(applied.rootLayerIds).toEqual(['bg-layer', 'existing'])
  })

  it('appends consecutive foreground fills on top in order', () => {
    let document = fillFixture(false)
    const first = createFillPatches(document, { color: '#ff0000', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'fill-1', selectionActive: false })
    expect(first.applied).toBe(true)
    if (!first.applied) return
    document = applyDocumentPatches(document, first.patches)
    const second = createFillPatches(document, { color: '#0000ff', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'fill-2', selectionActive: false })
    expect(second.applied).toBe(true)
    if (!second.applied) return
    const applied = applyDocumentPatches(document, second.patches)
    expect(applied.rootLayerIds).toEqual(['existing', 'fill-1', 'fill-2'])
  })

  it('rejects invalid colours/data URLs and unusable selection assets', () => {
    const document = fillFixture(false)
    expect(createFillPatches(document, { color: 'not-a-color', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', selectionActive: false }))
      .toEqual({ applied: false, reason: 'invalid' })
    expect(createFillPatches(document, { color: '#fff', colorDataUrl: 'data:image/svg+xml;base64,AAAA', placement: 'foreground', selectionActive: false }))
      .toEqual({ applied: false, reason: 'invalid' })
    const wrongSize = fillFixture(true)
    const selectionId = documentSelectionAssetId(wrongSize.id)
    wrongSize.assets[selectionId] = { ...wrongSize.assets[selectionId]!, width: 5, height: 5 }
    expect(createFillPatches(wrongSize, { color: '#fff', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', selectionActive: true }))
      .toEqual({ applied: false, reason: 'no-selection-asset' })
  })
})

describe('FILL-SELECTION-LIFECYCLE：活动选区与快照蒙版', () => {
  it('ignores a stale selection asset when no selection is active', () => {
    const document = fillFixture(true)
    const result = createFillPatches(document, {
      color: '#ff0000', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'fill-layer', selectionActive: false,
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    expect(result.selectionAssetId).toBeUndefined()
    expect(result.patches).toHaveLength(3)
    const applied = applyDocumentPatches(document, result.patches)
    expect(applied.layers['fill-layer']!.mask).toBeUndefined()
  })

  it('snapshots the active selection so later selections cannot change an existing fill', () => {
    const document = fillFixture(true)
    const result = createFillPatches(document, {
      color: '#ff0000', colorDataUrl: COLOR_DATA_URL, placement: 'foreground', layerId: 'fill-layer', selectionActive: true, selectionSnapshot: { dataUrl: COLOR_DATA_URL, width: 100, height: 80 },
    })
    expect(result.applied).toBe(true)
    if (!result.applied) return
    const applied = applyDocumentPatches(document, result.patches)
    const snapshotId = 'fill:fill-layer:mask'
    const snapshotSource = applied.assets[snapshotId]!.source
    const selectionId = documentSelectionAssetId(document.id)
    const laterSelectionDataUrl = 'data:image/png;base64,bGF0ZXItc2VsZWN0aW9u'
    const replaced = applyDocumentPatches(applied, [{
      op: 'replace',
      path: ['assets', selectionId],
      value: { ...applied.assets[selectionId]!, source: { kind: 'data', data: laterSelectionDataUrl } },
    }])
    expect(replaced.layers['fill-layer']!.mask).toMatchObject({ assetId: snapshotId })
    expect(replaced.assets[snapshotId]!.source).toEqual(snapshotSource)
    expect(replaced.assets[snapshotId]!.source).not.toEqual({ kind: 'data', data: laterSelectionDataUrl })
  })
})
