import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applySelectionRefinement, createSelectionRaster } from '../../src/core/selection/index.js'
import {
  combineMaskWithSelection,
  createSelectionToMaskPayload,
  emptyCoverage,
  fillMaskCoverage,
  fillSelectionAssetCoverage,
  invertCoverage,
  resolveMaskSpaceCoverage,
  selectAllCoverage,
  selectionFillValue,
  type SelectionToMaskMode,
} from '../../src/react/selection/selection-mask-operations.js'

/**
 * CUT-06 Golden：Selection ↔ Mask（空间转换、四模式组合、软边只作用一次、反选/全选/取消、黑白填充）。
 */

const IDENTITY = (coverage: { width: number; height: number; coverage: Uint8Array }): string =>
  `data:${coverage.width}x${coverage.height}:${Array.from(coverage.coverage).join(',')}`

function documentWithMask(input: { readonly documentWidth?: number; readonly documentHeight?: number } = {}) {
  const document = createEmptyDocument({
    id: 'doc',
    name: 'Doc',
    width: input.documentWidth ?? 16,
    height: input.documentHeight ?? 8,
    background: '#ffffff',
  })
  document.assets.source = {
    id: 'source', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 4,
  }
  document.assets.mask = {
    id: 'mask', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 4,
  }
  document.layers.layer = {
    id: 'layer', name: 'Layer', type: 'image', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 8, height: 4 },
    transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
    assetId: 'source',
    mask: { id: 'm1', assetId: 'mask', inverted: false, linked: true, enabled: true, origin: 'human' },
  }
  document.rootLayerIds = ['layer']
  return document
}

function documentWithoutMask() {
  const document = documentWithMask()
  const layer = document.layers.layer!
  const { mask: _mask, ...rest } = layer
  document.layers.layer = rest
  delete document.assets.mask
  return document
}

function raster(width: number, height: number, set: (x: number, y: number) => number) {
  const output = createSelectionRaster(width, height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) output.coverage[y * width + x] = set(x, y)
  }
  return output
}

describe('selection coverage → mask pixel space', () => {
  it('keeps mask-space selections untouched', () => {
    const document = documentWithMask()
    const selection = raster(8, 4, (x) => (x < 4 ? 255 : 0))
    const resolved = resolveMaskSpaceCoverage({ document, layerId: 'layer', maskAssetId: 'mask', selection })
    expect(resolved.error).toBeUndefined()
    expect(resolved.coverage).toBe(selection)
  })

  it('resamples document-level selections into the mask asset space', () => {
    const document = documentWithMask()
    // 文档 16×8，图层框 (0,0)8×4 ⇒ 文档左半 (0..8) 映射到蒙版资产 0..8。
    const selection = raster(16, 8, (x) => (x < 8 ? 255 : 0))
    const resolved = resolveMaskSpaceCoverage({ document, layerId: 'layer', maskAssetId: 'mask', selection })
    expect(resolved.error).toBeUndefined()
    expect(resolved.coverage.width).toBe(8)
    expect(resolved.coverage.height).toBe(4)
    expect(resolved.coverage.coverage.every((value) => value === 255)).toBe(true)
  })

  it('rejects a raster in an unsupported coordinate space', () => {
    const document = documentWithMask()
    const selection = raster(5, 5, () => 255)
    const resolved = resolveMaskSpaceCoverage({ document, layerId: 'layer', maskAssetId: 'mask', selection })
    expect(resolved.error).toMatch(/coordinate space/i)
  })
})

describe('four application modes (frozen combine semantics)', () => {
  // 现有蒙版：左半 255；选区：中间 2 列（x=3,4，蒙版空间）。
  const existing = raster(8, 4, (x) => (x < 4 ? 255 : 0))
  const incoming = raster(8, 4, (x) => (x === 3 || x === 4 ? 255 : 0))

  const combinedFor = (mode: SelectionToMaskMode) => {
    const result = combineMaskWithSelection({ existing: mode === 'new' ? undefined : existing, incoming, mode })
    expect(result.error).toBeUndefined()
    return Array.from({ length: 8 }, (_, x) => result.coverage.coverage[x]!)
  }

  it('replace takes the selection as-is', () => {
    expect(combinedFor('replace')).toEqual([0, 0, 0, 255, 255, 0, 0, 0])
  })

  it('add unions the existing mask with the selection (max)', () => {
    expect(combinedFor('add')).toEqual([255, 255, 255, 255, 255, 0, 0, 0])
  })

  it('subtract removes the selection from the existing mask', () => {
    expect(combinedFor('subtract')).toEqual([255, 255, 255, 0, 0, 0, 0, 0])
  })

  it('intersect keeps only the overlap', () => {
    // 现有蒙版只覆盖 x<4，选区是 x=3,4 ⇒ 交集只有 x=3。
    expect(combinedFor('intersect')).toEqual([0, 0, 0, 255, 0, 0, 0, 0])
  })

  it('new only applies when the layer has no mask', () => {
    expect(combineMaskWithSelection({ existing: undefined, incoming, mode: 'new' }).error).toBeUndefined()
    expect(combineMaskWithSelection({ existing, incoming, mode: 'new' }).error).toMatch(/already has a mask/i)
    expect(combineMaskWithSelection({ existing: undefined, incoming, mode: 'replace' }).error).toMatch(/does not have a mask/i)
  })
})

describe('single history payload for selection → mask', () => {
  it('attaches a mask when the layer has none', () => {
    const document = documentWithoutMask()
    const selection = raster(8, 4, (x) => (x < 4 ? 255 : 0))
    const payload = createSelectionToMaskPayload({
      document, layerId: 'layer', selection, mode: 'new', encode: IDENTITY,
    })
    expect(payload.error).toBeUndefined()
    expect(payload.assetPatch.op).toBe('add')
    expect(payload.assetPatch.path).toEqual(['assets', 'layer:mask-selection'])
    // 新建蒙版：patch 里必须出现 mask 的 attach（asset 挂到 layers.layer.mask）
    expect(payload.maskPatches.some((patch) => patch.path.join('.') === 'layers.layer.mask')).toBe(true)
    // 单次应用：combined 与输入逐字节一致
    expect(Array.from(payload.combined.coverage)).toEqual(Array.from(selection.coverage))
  })

  it('replaces the mask asset for an existing mask without touching refinement (no double feather)', () => {
    const document = documentWithMask()
    const selection = raster(8, 4, (x) => (x === 3 ? 128 : 0))
    const payload = createSelectionToMaskPayload({
      document, layerId: 'layer', selection, mode: 'replace', existingMaskCoverage: raster(8, 4, () => 255), encode: IDENTITY,
    })
    expect(payload.error).toBeUndefined()
    const assetIdPatch = payload.maskPatches.find((patch) => patch.path.join('.') === 'layers.layer.mask.assetId' && patch.op !== 'remove')
    expect(assetIdPatch && 'value' in assetIdPatch ? assetIdPatch.value : undefined).toBe('layer:mask-selection')
    // 不得写 mask.refinement（否则处理器会在渲染时二次羽化）
    expect(payload.maskPatches.some((patch) => patch.path.includes('refinement'))).toBe(false)
    // 选区已含的软边值被原样搬运（只应用一次）
    expect(payload.combined.coverage[1 * 8 + 3]).toBe(128)
    expect(payload.combined.coverage[0]).toBe(0)
  })

  it('frozen refinement is not applied a second time on conversion', () => {
    const document = documentWithMask()
    const base = raster(8, 4, (x) => (x >= 2 && x <= 5 ? 255 : 0))
    const refinedOnce = applySelectionRefinement(base, { featherPx: 2 })
    const refinedTwice = applySelectionRefinement(refinedOnce, { featherPx: 2 })
    // 前提：二次 refine 确实会改变数值（否则这条断言没有证伪力）
    expect(Array.from(refinedTwice.coverage)).not.toEqual(Array.from(refinedOnce.coverage))
    const payload = createSelectionToMaskPayload({
      document, layerId: 'layer', selection: refinedOnce, mode: 'replace', existingMaskCoverage: raster(8, 4, () => 0), encode: IDENTITY,
    })
    // 转蒙版必须逐字节等于"只 refine 一次"的覆盖度
    expect(Array.from(payload.combined.coverage)).toEqual(Array.from(refinedOnce.coverage))
    expect(Array.from(payload.combined.coverage)).not.toEqual(Array.from(refinedTwice.coverage))
  })

  it('rejects mode/mask mismatches', () => {
    const document = documentWithMask()
    const selection = raster(8, 4, () => 255)
    expect(createSelectionToMaskPayload({ document, layerId: 'layer', selection, mode: 'new', encode: IDENTITY }).error)
      .toMatch(/already has a mask/i)
    const noMask = documentWithoutMask()
    expect(createSelectionToMaskPayload({ document: noMask, layerId: 'layer', selection, mode: 'replace', encode: IDENTITY }).error)
      .toMatch(/does not have a mask/i)
  })
})

describe('invert / select all / deselect and black-white fill', () => {
  it('inverts, selects all and deselects with exact values', () => {
    const selection = raster(4, 2, (x) => (x === 0 ? 0 : 255))
    const inverted = invertCoverage(selection)
    expect(Array.from(inverted.coverage)).toEqual([255, 0, 0, 0, 255, 0, 0, 0])
    const all = selectAllCoverage(3, 2)
    expect(Array.from(all.coverage)).toEqual(Array(6).fill(255))
    const empty = emptyCoverage(2, 2)
    expect(Array.from(empty.coverage)).toEqual([0, 0, 0, 0])
    expect(selectionFillValue('white')).toBe(255)
    expect(selectionFillValue('black')).toBe(0)
  })

  it('fills black/white inside the selection and keeps the rest of the mask', () => {
    const existing = raster(8, 4, (x) => (x < 4 ? 255 : 0))
    const selection = raster(8, 4, (x) => (x >= 2 && x <= 5 ? 255 : 0))
    const white = fillMaskCoverage({ existing, selection, fill: 'white' }).coverage
    expect(Array.from({ length: 8 }, (_, x) => white.coverage[x]!)).toEqual([255, 255, 255, 255, 255, 255, 0, 0])
    const black = fillMaskCoverage({ existing, selection, fill: 'black' }).coverage
    expect(Array.from({ length: 8 }, (_, x) => black.coverage[x]!)).toEqual([255, 255, 0, 0, 0, 0, 0, 0])
  })

  it('builds the content-scope fill asset with zero outside the selection', () => {
    const selection = raster(4, 1, (x) => (x === 1 || x === 2 ? 200 : 0))
    expect(Array.from(fillSelectionAssetCoverage({ selection, fill: 'white' }).coverage)).toEqual([0, 255, 255, 0])
    expect(Array.from(fillSelectionAssetCoverage({ selection, fill: 'black' }).coverage)).toEqual([0, 0, 0, 0])
  })
})
