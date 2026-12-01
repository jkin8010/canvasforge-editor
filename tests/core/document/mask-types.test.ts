import { describe, expect, it } from 'vitest'

import { createEmptyDocument, createAddRasterMaskPatches, createAttachRasterMaskPatches, createRasterMaskFromLayerPatches, createRemoveRasterMaskPatches, createSelectionFromMask, createSelectionMaskPatches, createUpdateMaskPatches, createVectorMaskPatches } from '../../../src/core/index.js'
import type { ImageLayer, ShapeLayer, TextLayer } from '../../../src/core/document/types.js'

const shape = (id: string): ShapeLayer => ({
  id,
  type: 'shape',
  name: id,
  parentId: null,
  visible: true,
  locked: false,
  opacity: 1,
  blendMode: 'normal',
  size: { width: 10, height: 10 },
  transform: {
    x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0,
    skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  },
  shape: 'rectangle',
  fill: { kind: 'solid', color: '#fff' },
})

const image = (id: string): ImageLayer => ({
  ...shape(id),
  type: 'image',
  assetId: `${id}-source`,
})

const text = (id: string): TextLayer => ({
  ...shape(id),
  type: 'text',
  text: 'Mask',
  fontFamily: 'Arial',
  fontSize: 24,
  align: 'left',
  fill: { kind: 'solid', color: '#000' },
})

describe('raster mask patches', () => {
  it('projects a raster mask back into a serializable selection', () => {
    const document = createEmptyDocument({ id: 'mask-selection', name: 'Mask selection', width: 100, height: 100 })
    document.layers.image = {
      ...image('image'),
      mask: {
        id: 'mask', assetId: 'mask-asset', enabled: true, inverted: false,
        revision: { id: 'revision-1', origin: 'human', sourceRevision: 'source-v1' },
      },
    }
    document.assets['mask-asset'] = {
      id: 'mask-asset', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,mask' }, width: 100, height: 80,
    }
    expect(createSelectionFromMask(document, 'image')).toEqual({
      selection: {
        sourceLayerId: 'image',
        sourceRevision: 'source-v1',
        definition: { kind: 'raster', assetId: 'mask-asset', width: 100, height: 80 },
      },
    })
  })

  it('creates validated patches for mask state changes', () => {
    const document = createEmptyDocument({ id: 'mask-state', name: 'Mask state', width: 100, height: 100 })
    document.layers.image = { ...image('image'), mask: { id: 'mask', assetId: 'mask-asset', enabled: true, inverted: false } }
    const result = createUpdateMaskPatches(document, 'image', { enabled: false, inverted: true })
    expect(result.error).toBeUndefined()
    expect(result.patches).toEqual([
      { op: 'replace', path: ['layers', 'image', 'mask', 'enabled'], value: false },
      { op: 'replace', path: ['layers', 'image', 'mask', 'inverted'], value: true },
    ])
    expect(createUpdateMaskPatches(document, 'missing', { enabled: false }).error).toContain('does not exist')
    expect(createUpdateMaskPatches(document, 'image', {}).error).toContain('empty')
  })

  it('adds refinement state on first slider edit', () => {
    const document = createEmptyDocument({ id: 'mask-refinement', name: 'Mask refinement', width: 100, height: 100 })
    document.layers.image = { ...image('image'), mask: { id: 'mask', assetId: 'mask-asset', enabled: true, inverted: false } }
    const result = createUpdateMaskPatches(document, 'image', { refinement: { smooth: 42 } })
    expect(result.patches).toEqual([{
      op: 'add',
      path: ['layers', 'image', 'mask', 'refinement'],
      value: { smooth: 42, feather: 0, contrast: 0, shiftEdge: 0 },
    }])
  })

  it('attaches a materialized raster selection as a human mask', () => {
    const document = createEmptyDocument({ id: 'selection-mask', name: 'Selection mask', width: 100, height: 100 })
    document.layers.image = image('image')
    document.rootLayerIds.push('image')
    document.assets['image-source'] = {
      id: 'image-source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,source' }, width: 100, height: 80,
      checksum: 'source-v1',
    }
    document.assets.selection = {
      id: 'selection', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,selection' }, width: 100, height: 80,
    }
    const result = createSelectionMaskPatches(document, 'image', {
      sourceLayerId: 'image',
      sourceRevision: 'source-v1',
      definition: { kind: 'raster', assetId: 'selection', width: 100, height: 80 },
    })
    expect(result.error).toBeUndefined()
    expect(result.patches).toHaveLength(2)
    expect(result.patches[1]).toMatchObject({
      path: ['layers', 'image', 'mask'],
      value: { origin: 'human', revision: { algorithm: 'selection-rasterize', sourceRevision: 'source-v1' } },
    })
  })

  it('requires processor materialization for vector selections', () => {
    const result = createSelectionMaskPatches(createEmptyDocument({ id: 'selection-mask', name: 'Selection mask', width: 100, height: 100 }), 'image', {
      sourceLayerId: 'image',
      sourceRevision: 'source-v1',
      definition: {
        kind: 'vector',
        path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
        fillRule: 'nonzero',
      },
    })
    expect(result.patches).toEqual([])
    expect(result.error).toContain('rasterized by the image processor')
  })

  it('attaches an AI mask asset without changing the source image', () => {
    const document = createEmptyDocument({ id: 'ai-mask', name: 'AI mask', width: 100, height: 100 })
    document.layers.image = image('image')
    document.rootLayerIds.push('image')
    document.assets['image-source'] = {
      id: 'image-source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,source' }, width: 100, height: 100,
      checksum: 'source-v1',
    }
    const result = createAttachRasterMaskPatches(document, 'image', {
      asset: {
        id: 'ai-mask-asset', kind: 'image', mimeType: 'image/png',
        source: { kind: 'data', data: 'data:image/png;base64,mask' }, width: 100, height: 100,
      },
      sourceRevision: 'source-v1',
      algorithm: 'subject-segmentation-v1',
    })

    expect(result.error).toBeUndefined()
    expect(result.patches).toHaveLength(3)
    expect(result.patches[2]).toMatchObject({
      path: ['layers', 'image', 'mask'],
      value: {
        assetId: 'ai-mask-asset',
        origin: 'ai',
        revision: { sourceRevision: 'source-v1', algorithm: 'subject-segmentation-v1' },
      },
    })
    expect(document.layers.image).not.toHaveProperty('mask')
  })

  it('rejects a stale AI mask before creating patches', () => {
    const document = createEmptyDocument({ id: 'ai-mask', name: 'AI mask', width: 100, height: 100 })
    document.layers.image = image('image')
    document.rootLayerIds.push('image')
    document.assets['image-source'] = {
      id: 'image-source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,source' }, width: 100, height: 100,
      checksum: 'source-v2',
    }
    const result = createAttachRasterMaskPatches(document, 'image', {
      asset: {
        id: 'bad-mask', kind: 'image', mimeType: 'image/png',
        source: { kind: 'data', data: 'data:image/png;base64,mask' }, width: 100, height: 100,
      },
      sourceRevision: 'source-v1',
    })

    expect(result.patches).toEqual([])
    expect(result.error).toContain('revision')
  })

  it('creates a mask asset and enabled mask in one reversible patch set', () => {
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.shape = shape('shape')
    document.rootLayerIds.push('shape')
    const result = createAddRasterMaskPatches(document, 'shape')

    expect(result.patches).toHaveLength(3)
    expect(result.maskId).toBe('shape-mask')
    expect(result.assetId).toBe('shape-mask-asset')
    expect(result.patches[2]).toMatchObject({
      op: 'add',
      path: ['layers', 'shape', 'mask'],
      value: { id: 'shape-mask', assetId: 'shape-mask-asset', enabled: true, inverted: false },
    })
  })

  // PROC-03 钉住的事实：新建遮罩是**有意**的 SVG 容器，依赖处理器边界归一化（`rasterBytes`）。
  // 若有人把它改成 PNG（例如引入未压缩 deflate 编码器），这里会失败并指向决策记录。
  it('creates the add-mask asset as an intentional svg container', () => {
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.shape = shape('shape')
    document.rootLayerIds.push('shape')
    const result = createAddRasterMaskPatches(document, 'shape')

    const [assetPatch, originalPatch] = result.patches
    const dataUrl = (patch: (typeof result.patches)[number] | undefined): string =>
      String((patch as { value?: { source?: { data?: string } } } | undefined)?.value?.source?.data ?? '')

    expect(assetPatch).toMatchObject({
      op: 'add',
      path: ['assets', 'shape-mask-asset'],
      // 同步 PNG 只能写未压缩 deflate ⇒ 960×640 时 data URL 820,226 字符 vs SVG 239 字符。
      value: { kind: 'image', mimeType: 'image/svg+xml', width: 10, height: 10 },
    })
    expect(dataUrl(assetPatch).startsWith('data:image/svg+xml')).toBe(true)
    // pristine original 与当前遮罩同内容、不同资产（LAB-01 的保真形状）。
    expect(originalPatch).toMatchObject({ op: 'add', path: ['assets', 'shape-mask-original'] })
    expect(dataUrl(originalPatch)).toBe(dataUrl(assetPatch))
  })

  it('removes the mask and its unreferenced asset', () => {
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.shape = { ...shape('shape'), mask: { id: 'mask', assetId: 'asset', inverted: false } }
    document.assets.asset = {
      id: 'asset', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,' },
    }
    expect(createRemoveRasterMaskPatches(document, 'shape')).toEqual([
      { op: 'remove', path: ['layers', 'shape', 'mask'] },
      { op: 'remove', path: ['assets', 'asset'] },
    ])
  })

  it('removes the mask and both distinct assets exactly once', () => {
    // 正常产品流：`assetId` 与 `originalAssetId` 是两个不同资产（`createAddRasterMaskPatches`
    // 总是分配独立 id）——本用例把该形状钉死，证明修复对它没有行为变化。
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.shape = {
      ...shape('shape'),
      mask: { id: 'mask', assetId: 'asset', originalAssetId: 'original-asset', inverted: false },
    }
    expect(createRemoveRasterMaskPatches(document, 'shape')).toEqual([
      { op: 'remove', path: ['layers', 'shape', 'mask'] },
      { op: 'remove', path: ['assets', 'asset'] },
      { op: 'remove', path: ['assets', 'original-asset'] },
    ])
  })

  it('never queues the same asset removal twice when both mask fields share one asset', () => {
    // 回归：`originalAssetId === assetId`（playground fixture / 手工文档）时曾经生成两条相同路径的
    // 删除补丁，应用第二条会抛 `Cannot remove missing path: assets.<id>`。
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.image = {
      ...image('image'),
      mask: { id: 'mask', assetId: 'shared-asset', originalAssetId: 'shared-asset', inverted: false },
    }
    const patches = createRemoveRasterMaskPatches(document, 'image')

    expect(patches).toEqual([
      { op: 'remove', path: ['layers', 'image', 'mask'] },
      { op: 'remove', path: ['assets', 'shared-asset'] },
    ])
    expect(patches.filter((patch) => patch.op === 'remove' && patch.path[0] === 'assets')).toHaveLength(1)
  })

  it('keeps an asset that another layer references through either mask field', () => {
    // 旧实现逐字段判定：`originalAssetId` 只与别的图层的 `originalAssetId` 比较，
    // 于是会删掉“仍被另一图层当作 mask.assetId 使用”的资产。
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.image = {
      ...image('image'),
      mask: { id: 'mask-a', assetId: 'a-own', originalAssetId: 'shared', inverted: false },
    }
    document.layers.other = {
      ...image('other'),
      mask: { id: 'mask-b', assetId: 'shared', inverted: false },
    }

    expect(createRemoveRasterMaskPatches(document, 'image')).toEqual([
      { op: 'remove', path: ['layers', 'image', 'mask'] },
      { op: 'remove', path: ['assets', 'a-own'] },
    ])
  })

  it('converts a sibling shape into a linked vector mask', () => {
    const document = createEmptyDocument({ id: 'mask', name: 'Mask', width: 100, height: 100 })
    document.layers.shape = shape('shape')
    document.layers.target = { ...shape('target'), fill: { kind: 'solid', color: '#000' } }
    document.rootLayerIds.push('shape', 'target')

    expect(createVectorMaskPatches(document, 'target', 'shape')).toEqual([
      {
        op: 'add',
        path: ['layers', 'target', 'mask'],
        value: {
          id: 'target-mask',
          sourceLayerId: 'shape',
          inverted: false,
          linked: true,
          enabled: true,
        },
      },
      { op: 'replace', path: ['layers', 'shape', 'visible'], value: false },
    ])
  })

  it('converts a sibling text layer into a linked vector mask', () => {
    const document = createEmptyDocument({ id: 'text-mask', name: 'Text mask', width: 100, height: 100 })
    document.layers.text = text('text')
    document.layers.target = { ...shape('target'), fill: { kind: 'solid', color: '#000' } }
    document.rootLayerIds.push('text', 'target')

    expect(createVectorMaskPatches(document, 'target', 'text')).toEqual([
      {
        op: 'add',
        path: ['layers', 'target', 'mask'],
        value: {
          id: 'target-mask',
          sourceLayerId: 'text',
          inverted: false,
          linked: true,
          enabled: true,
        },
      },
      { op: 'replace', path: ['layers', 'text', 'visible'], value: false },
    ])
  })

  it('converts a sibling shape into a raster mask asset', () => {
    const document = createEmptyDocument({ id: 'rasterize-shape', name: 'Rasterize shape', width: 100, height: 100 })
    document.layers.shape = { ...shape('shape'), transform: { ...shape('shape').transform, x: 10, y: 20 } }
    document.layers.image = { ...image('image'), size: { width: 100, height: 80 } }
    document.rootLayerIds.push('shape', 'image')
    document.assets['image-source'] = {
      id: 'image-source', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,source' }, width: 200, height: 160,
      checksum: 'source-v1',
    }

    const result = createRasterMaskFromLayerPatches(document, 'image', 'shape')
    expect(result.error).toBeUndefined()
    expect(result.patches).toHaveLength(4)
    expect(result.patches[0]).toMatchObject({ path: ['assets', 'image-mask-asset'] })
    expect(result.patches[2]).toMatchObject({
      path: ['layers', 'image', 'mask'],
      value: { origin: 'human', revision: { algorithm: 'vector-layer-rasterize', sourceRevision: 'source-v1' } },
    })
    expect(result.patches[3]).toEqual({ op: 'replace', path: ['layers', 'shape', 'visible'], value: false })
    expect((result.patches[0] as { value: { source: { data: string } } }).value.source.data).toContain('fill%3D%22black%22')
  })
})
