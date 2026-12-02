import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import {
  applyAffine2D,
  createLayerMaskProjection,
  invertAffine2D,
  layerDocumentMatrix,
  layerLocalMatrix,
  projectMaskIntoLeafSpace,
} from '../../src/react/selection/mask-projection.js'
import { createVectorLayerDataUrl } from '../../src/engine/leafer/vector-mask-svg.js'
import { createSelectionRaster } from '../../src/core/selection/index.js'
import {
  composeDocumentImage,
  layerAncestry,
  prepareWandCompositionAssets,
} from '../../src/react/selection/selection-wand.js'

/** FIX-MASK-CHAIN：投影必须沿 parentId 链累积祖先矩阵，越界必须透明。 */

const TRANSFORM = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }

interface LayerLike {
  readonly id: string
  readonly parentId?: string | null
  readonly transform: Record<string, unknown>
  [key: string]: unknown
}

function layer(id: string, type: 'group' | 'image' | 'shape' | 'text', size: { width: number; height: number }, transform: Record<string, unknown>, extra: Record<string, unknown> = {}): LayerLike {
  return { id, type, name: id, parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size, transform: { ...TRANSFORM, ...transform }, ...extra } as unknown as LayerLike
}

function documentWith(...layers: LayerLike[]): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 960, height: 640, background: '#ffffff' })
  for (const entry of layers) document.layers[entry.id] = entry as never
  document.rootLayerIds = layers.filter((entry) => !entry.parentId).map((entry) => entry.id)
  return document
}

function maskImage(width: number, height: number, decide: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = decide(x, y)
      const index = (y * width + x) * 4
      data[index] = value
      data[index + 1] = value
      data[index + 2] = value
      data[index + 3] = 255
    }
  }
  return { width, height, data }
}

describe('layer pivot semantics (FIX-PIVOT-PARITY)', () => {
  it('rotates about the top-left origin and ignores transform.pivot', () => {
    const transform = { ...TRANSFORM, x: 100, y: 40, rotation: 35 }
    const layerA = layer('a', 'image', { width: 200, height: 100 }, transform, { assetId: 'a' })
    const layerB = layer('b', 'image', { width: 200, height: 100 }, { ...transform, pivot: { x: 0, y: 0 } }, { assetId: 'b' })
    const matrix = layerLocalMatrix(layerA as never)
    const origin = applyAffine2D(matrix, 0, 0)
    expect(origin.x).toBeCloseTo(100, 6)
    expect(origin.y).toBeCloseTo(40, 6)
    const far = applyAffine2D(matrix, 200, 0)
    const radians = (35 * Math.PI) / 180
    expect(far.x).toBeCloseTo(100 + 200 * Math.cos(radians), 6)
    expect(far.y).toBeCloseTo(40 + 200 * Math.sin(radians), 6)
    // pivot 字段不参与（Leafer 实际口径；Fabric 差异另立卡）。
    const other = layerLocalMatrix(layerB as never)
    expect(other.a).toBeCloseTo(matrix.a, 12)
    expect(other.b).toBeCloseTo(matrix.b, 12)
    expect(other.e).toBeCloseTo(matrix.e, 12)
    expect(other.f).toBeCloseTo(matrix.f, 12)
  })

  it('does not pre-scale text font size in the SVG projection', () => {
    const text = layer('text', 'text', { width: 120, height: 40 }, { ...TRANSFORM, scaleY: 3 }, {
      text: 'ABC', fontFamily: 'sans-serif', fontSize: 12, align: 'left', fill: { kind: 'solid', color: '#101010' },
    }) as never as Parameters<typeof createVectorLayerDataUrl>[0]
    const svg = decodeURIComponent(createVectorLayerDataUrl(text)!.split(',').slice(1).join(','))
    expect(svg).toContain('font-size="12"')
  })
})

describe('group mask projection matrix', () => {
  it('maps leaf asset pixels to group-local mask pixels and back (translation)', () => {
    const group = layer('group', 'group', { width: 960, height: 640 }, { x: 160, y: 40 })
    const leaf = layer('leaf', 'image', { width: 300, height: 200 }, { x: 500, y: 300 }, { assetId: 'leaf', parentId: 'group' })
    const document = documentWith(group, leaf)
    const projection = createLayerMaskProjection({ document, maskOwnerId: 'group', leafId: 'leaf', maskWidth: 960, maskHeight: 640, leafWidth: 300, leafHeight: 200 })
    expect(applyAffine2D(projection.leafToMask, 0, 0)).toEqual({ x: 340, y: 260 })
    expect(applyAffine2D(projection.leafToMask, 300, 200)).toEqual({ x: 640, y: 460 })
    const back = applyAffine2D(projection.maskToLeaf, 340, 260)
    expect(back.x).toBeCloseTo(0, 6)
    expect(back.y).toBeCloseTo(0, 6)
    const maskPoint = applyAffine2D(projection.leafToMask, 123, 45)
    const roundTrip = applyAffine2D(projection.maskToLeaf, maskPoint.x, maskPoint.y)
    expect(roundTrip.x).toBeCloseTo(123, 6)
    expect(roundTrip.y).toBeCloseTo(45, 6)
  })

  it('includes the group transform scale and flip', () => {
    const scaledGroup = layer('group', 'group', { width: 960, height: 640 }, { x: 160, y: 40, scaleX: 2, scaleY: 2 })
    const leaf = layer('leaf', 'image', { width: 300, height: 200 }, { x: 500, y: 300 }, { assetId: 'leaf', parentId: 'group' })
    const scaled = createLayerMaskProjection({ document: documentWith(scaledGroup, leaf), maskOwnerId: 'group', leafId: 'leaf', maskWidth: 960, maskHeight: 640, leafWidth: 300, leafHeight: 200 })
    // 叶层位于组内 ⇒ 映射到"组本地"必然与组自身变换无关（子层也在同一变换下）；
    // 链式矩阵保证这一点，而文档矩阵会随组 scale 改变。
    expect(applyAffine2D(scaled.leafToMask, 0, 0)).toEqual({ x: 340, y: 260 })
    expect(applyAffine2D(scaled.leafToMask, 300, 200)).toEqual({ x: 640, y: 460 })
    expect(applyAffine2D(layerDocumentMatrix(documentWith(scaledGroup, leaf), 'leaf'), 0, 0)).toEqual({ x: 840, y: 560 })

    const flippedGroup = layer('group', 'group', { width: 960, height: 640 }, { x: 160, y: 40, flipX: true })
    const flipped = createLayerMaskProjection({ document: documentWith(flippedGroup, leaf), maskOwnerId: 'group', leafId: 'leaf', maskWidth: 960, maskHeight: 640, leafWidth: 300, leafHeight: 200 })
    expect(applyAffine2D(flipped.leafToMask, 0, 0)).toEqual({ x: 340, y: 260 })
    // flip 由链式矩阵在文档空间体现。
    expect(applyAffine2D(layerDocumentMatrix(documentWith(flippedGroup, leaf), 'leaf'), 0, 0)).toEqual({ x: -180, y: 300 })
  })

  it('walks the full ancestor chain (nested groups with scale/rotation/translate)', () => {
    const outer = layer('outer', 'group', { width: 400, height: 300 }, { x: 100, y: 50, scaleX: 1.5, scaleY: 1.5 })
    const inner = layer('inner', 'group', { width: 400, height: 300 }, { x: 140, y: 80 }, { parentId: 'outer' })
    const leaf = layer('leaf', 'image', { width: 80, height: 60 }, { x: 120, y: 90 }, { assetId: 'leaf', parentId: 'inner' })
    const document = documentWith(outer, inner, leaf)
    // 无旋转时的手算 golden：outer scale 1.5 @ (100,50)，inner translate (40,30)，leaf translate (-20,10)。
    const matrix = layerDocumentMatrix(document, 'leaf')
    expect(applyAffine2D(matrix, 0, 0)).toEqual({ x: 130, y: 110 })
    expect(applyAffine2D(matrix, 80, 60)).toEqual({ x: 250, y: 200 })
    // 与采样合成器的 layerAncestry 完全一致。
    const ancestry = layerAncestry(document, 'leaf')
    expect(ancestry.matrix.a).toBeCloseTo(matrix.a, 10)
    expect(ancestry.matrix.b).toBeCloseTo(matrix.b, 10)
    expect(ancestry.matrix.c).toBeCloseTo(matrix.c, 10)
    expect(ancestry.matrix.d).toBeCloseTo(matrix.d, 10)
    expect(ancestry.matrix.e).toBeCloseTo(matrix.e, 10)
    expect(ancestry.matrix.f).toBeCloseTo(matrix.f, 10)
    // 投影到外层组蒙版（mask=owner size）⇒ 组本地像素。
    const projection = createLayerMaskProjection({ document, maskOwnerId: 'outer', leafId: 'leaf', maskWidth: 400, maskHeight: 300, leafWidth: 80, leafHeight: 60 })
    const maskOrigin = applyAffine2D(projection.leafToMask, 0, 0)
    const maskFar = applyAffine2D(projection.leafToMask, 80, 60)
    expect(maskOrigin.x).toBeCloseTo(20, 6)
    expect(maskOrigin.y).toBeCloseTo(40, 6)
    expect(maskFar.x).toBeCloseTo(100, 6)
    expect(maskFar.y).toBeCloseTo(100, 6)
    const back = applyAffine2D(projection.maskToLeaf, 100, 100)
    expect(back.x).toBeCloseTo(80, 6)
    expect(back.y).toBeCloseTo(60, 6)

    // 旋转也走同一条精确链（与 ancestry 对比 + 逆映射自洽）。
    const rotatedOuter: LayerLike = { ...outer, transform: { ...outer.transform, rotation: 10 } }
    const rotated = documentWith(rotatedOuter, inner, leaf)
    const rotatedMatrix = layerDocumentMatrix(rotated, 'leaf')
    const rotatedAncestry = layerAncestry(rotated, 'leaf')
    expect(rotatedAncestry.matrix.a).toBeCloseTo(rotatedMatrix.a, 10)
    expect(rotatedAncestry.matrix.b).toBeCloseTo(rotatedMatrix.b, 10)
    const rotatedProjection = createLayerMaskProjection({ document: rotated, maskOwnerId: 'outer', leafId: 'leaf', maskWidth: 400, maskHeight: 300, leafWidth: 80, leafHeight: 60 })
    const roundTrip = applyAffine2D(rotatedProjection.maskToLeaf, ...Object.values(applyAffine2D(rotatedProjection.leafToMask, 40, 20)) as [number, number])
    expect(roundTrip.x).toBeCloseTo(40, 6)
    expect(roundTrip.y).toBeCloseTo(20, 6)
  })

  it('resamples a group mask into the leaf pixel space', () => {
    const group = layer('group', 'group', { width: 8, height: 8 }, { x: 0, y: 0 })
    const leaf = layer('leaf', 'shape', { width: 4, height: 4 }, { x: 2, y: 2 }, { parentId: 'group' })
    const document = documentWith(group, leaf)
    const projection = createLayerMaskProjection({ document, maskOwnerId: 'group', leafId: 'leaf', maskWidth: 8, maskHeight: 8, leafWidth: 4, leafHeight: 4 })
    const projected = projectMaskIntoLeafSpace(projection, maskImage(8, 8, (x) => (x < 4 ? 255 : 0)))
    expect(projected.width).toBe(4)
    expect(projected.height).toBe(4)
    expect(projected.data[0]).toBe(255)
    expect(projected.data[1 * 4]).toBe(255)
    expect(projected.data[3 * 4]).toBe(0)
  })
})

describe('sampling with offset/smaller leaves inheriting a group mask', () => {
  it('projects an inherited raster group mask to an offset image leaf before compositing', async () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
    document.canvas.background = { kind: 'solid', color: 'transparent' } as never
    document.assets.groupMask = { id: 'groupMask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    document.assets.child = { id: 'child', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
    const groupMask = maskImage(8, 8, (x) => (x < 4 ? 255 : 0))
    const childImage = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) }
    document.layers.group = layer('group', 'group', { width: 8, height: 8 }, { x: 0, y: 0 }, {
      childIds: ['child'],
      mask: { id: 'group-mask-ref', assetId: 'groupMask', inverted: false, enabled: true },
    }) as never
    document.layers.child = layer('child', 'image', { width: 4, height: 4 }, { x: 2, y: 2 }, { assetId: 'child', parentId: 'group' }) as never
    document.rootLayerIds = ['group']
    const assets: Record<string, typeof groupMask> = { groupMask, child: childImage }
    const prepared = await prepareWandCompositionAssets(document, {
      loadAsset: async (assetId) => assets[assetId],
      loadDataUrl: async () => undefined,
    })
    expect(prepared.maskImages.get('child')?.width).toBe(4)
    const composed = await composeDocumentImage({ document, images: prepared.images, maskImages: prepared.maskImages })
    const pixel = (x: number, y: number) => Array.from(composed.image.data.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4))
    expect(pixel(2, 2)).toEqual([255, 255, 255, 255])
    expect(pixel(5, 2)).toEqual([0, 0, 0, 0])
  })

  it('keeps sampled visibility correct under a scaled and rotated group', async () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 64, height: 64, background: '#ffffff' })
    document.canvas.background = { kind: 'solid', color: 'transparent' } as never
    document.assets.groupMask = { id: 'groupMask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    document.assets.child = { id: 'child', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
    const groupMask = maskImage(8, 8, (x) => (x < 4 ? 255 : 0))
    const childImage = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) }
    document.layers.group = layer('group', 'group', { width: 8, height: 8 }, { x: 16, y: 16, scaleX: 1.5, scaleY: 1.5, rotation: 10 }, {
      childIds: ['child'],
      mask: { id: 'group-mask-ref', assetId: 'groupMask', inverted: false, enabled: true },
    }) as never
    document.layers.child = layer('child', 'image', { width: 4, height: 4 }, { x: 18, y: 18 }, { assetId: 'child', parentId: 'group' }) as never
    document.rootLayerIds = ['group']
    const assets: Record<string, typeof groupMask> = { groupMask, child: childImage }
    const prepared = await prepareWandCompositionAssets(document, {
      loadAsset: async (assetId) => assets[assetId],
      loadDataUrl: async () => undefined,
    })
    const composed = await composeDocumentImage({ document, images: prepared.images, maskImages: prepared.maskImages })
    const pixel = (x: number, y: number) => Array.from(composed.image.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 4))
    const leafMatrix = layerDocumentMatrix(document, 'child')
    const visible = applyAffine2D(leafMatrix, 1, 1)
    const hidden = applyAffine2D(leafMatrix, 3, 3)
    expect(pixel(Math.floor(visible.x), Math.floor(visible.y))[3]).toBe(255)
    expect(pixel(Math.floor(hidden.x), Math.floor(hidden.y))[3]).toBe(0)
  })
})

describe('out-of-range mask projection', () => {
  it('keeps pixels outside the mask range transparent instead of clamping to the edge', () => {
    const group = layer('group', 'group', { width: 4, height: 4 }, { x: 0, y: 0 })
    const leaf = layer('leaf', 'shape', { width: 8, height: 8 }, { x: 0, y: 0 }, { parentId: 'group' })
    const document = documentWith(group, leaf)
    const projection = createLayerMaskProjection({ document, maskOwnerId: 'group', leafId: 'leaf', maskWidth: 4, maskHeight: 4, leafWidth: 8, leafHeight: 8 })
    const projected = projectMaskIntoLeafSpace(projection, maskImage(4, 4, () => 255))
    // 左上 4×4 映射到蒙版内 ⇒ 白；右下越界 ⇒ 透明（level 0），不得夹取白边。
    expect(projected.data[(1 * 8 + 1) * 4]).toBe(255)
    expect(projected.data[(6 * 8 + 6) * 4]).toBe(0)
    expect(projected.data[(6 * 8 + 6) * 4 + 3]).toBe(0)
  })

  it('inverted group mask keeps out-of-range regions visible (level 0 -> 255 downstream)', async () => {
    const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
    document.canvas.background = { kind: 'solid', color: 'transparent' } as never
    document.assets.groupMask = { id: 'groupMask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
    document.assets.child = { id: 'child', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    const groupMask = maskImage(4, 4, () => 255)
    const childImage = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(255) }
    document.layers.group = layer('group', 'group', { width: 4, height: 4 }, { x: 0, y: 0 }, {
      childIds: ['child'],
      mask: { id: 'group-mask-ref', assetId: 'groupMask', inverted: true, enabled: true },
    }) as never
    document.layers.child = layer('child', 'image', { width: 8, height: 8 }, { x: 0, y: 0 }, { assetId: 'child', parentId: 'group' }) as never
    document.rootLayerIds = ['group']
    const assets: Record<string, typeof groupMask> = { groupMask, child: childImage }
    const prepared = await prepareWandCompositionAssets(document, {
      loadAsset: async (assetId) => assets[assetId],
      loadDataUrl: async () => undefined,
    })
    const composed = await composeDocumentImage({ document, images: prepared.images, maskImages: prepared.maskImages })
    const alphaAt = (x: number, y: number) => composed.image.data[(y * 8 + x) * 4 + 3]
    // 蒙版内全白 + inverted ⇒ level 255 反相为 0（隐藏）；越界 level 0 反相为 255（可见）。
    expect(alphaAt(1, 1)).toBe(0)
    expect(alphaAt(6, 6)).toBe(255)
  })
})

describe('degenerate matrices', () => {
  it('keeps the sign of a near-zero determinant instead of flipping orientation', () => {
    // 负的近似零行列式（极扁的镜像缩放）：夹到 +1e-12 会让逆矩阵整体反号，
    // 下游把每个像素都映射到蒙版外，静默得到全透明蒙版。
    const inverted = invertAffine2D({ a: -1e-13, b: 0, c: 0, d: 1, e: 0, f: 0 })
    // a = d/safe：safe 为负 ⇒ a 为负。修复前 a 会被算成 +1e12（方向翻转的巨量缩放）。
    expect(inverted.a).toBeLessThan(0)
    expect(inverted.d).toBeGreaterThan(0)
    const positive = invertAffine2D({ a: 1e-13, b: 0, c: 0, d: 1, e: 0, f: 0 })
    expect(positive.a).toBeGreaterThan(0)
  })

  it('stops walking a cyclic parent chain instead of hanging', () => {
    // applyDocumentPatches 不校验图层树：外部补丁可以写出 parentId 互指的文档。
    const document = documentWith(
      layer('a', 'group', { width: 4, height: 4 }, { x: 0, y: 0 }, { parentId: 'b' }),
      layer('b', 'group', { width: 4, height: 4 }, { x: 0, y: 0 }, { parentId: 'a' }),
    )
    expect(layerDocumentMatrix(document, 'a')).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
  })
})
