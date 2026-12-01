import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { applyDocumentPatches } from '../../src/core/document/apply-document-patches.js'
import {
  clampCropPoint,
  constrainCropDrawToAspect,
  constrainCropRectToAspect,
  createCropPatches,
  cropRound,
  cropDocument,
  isPointInCropRect,
  moveCropRect,
  normalizeCropRect,
} from '../../src/react/crop/crop-document.js'

/** CUT-07-CROP-01：裁切纯函数（规范化 / 补丁构造 / 原地与越界语义）。 */

function cropFixture(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'crop-doc', name: 'Crop', width: 100, height: 80, background: '#ffffff' })
  const asset = { id: 'asset', kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 100, height: 80 }
  const maskAsset = { id: 'maskAsset', kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 100, height: 80 }
  document.assets.asset = asset
  document.assets.maskAsset = maskAsset
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.root = {
    id: 'root', type: 'image', name: 'Root', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 60, height: 40 }, transform: { ...transform, x: 10, y: 20 }, assetId: 'asset',
    mask: { id: 'mask-ref', assetId: 'maskAsset', inverted: false, enabled: true },
  } as never
  document.layers.group = {
    id: 'group', type: 'group', name: 'Group', parentId: null, visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 50, height: 50 }, transform: { ...transform, x: 30, y: 40 }, childIds: ['child'],
  } as never
  document.layers.child = {
    id: 'child', type: 'image', name: 'Child', parentId: 'group', visible: true, locked: false, opacity: 1,
    blendMode: 'source-over', size: { width: 20, height: 20 }, transform: { ...transform, x: 60, y: 70 }, assetId: 'asset',
  } as never
  document.rootLayerIds = ['root', 'group']
  document.guides = [
    { id: 'v1', orientation: 'vertical', position: 10 },
    { id: 'v2', orientation: 'vertical', position: 30 },
    { id: 'h1', orientation: 'horizontal', position: 15 },
    { id: 'h2', orientation: 'horizontal', position: 90 },
  ]
  return document
}

describe('normalizeCropRect', () => {
  it('rounds with the contract sign-round and clamps to the canvas', () => {
    expect(cropRound(10.5)).toBe(11)
    expect(cropRound(10.4)).toBe(10)
    expect(cropRound(-10.5)).toBe(-11)
    expect(cropRound(Number.NaN)).toBeUndefined()
    expect(normalizeCropRect({ x: 10.4, y: 9.6, width: 20.5, height: 13.4 }, { width: 100, height: 80 }))
      .toEqual({ x: 10, y: 10, width: 21, height: 13 })
    // 越界：左侧/上方裁掉，右下保留。
    expect(normalizeCropRect({ x: -20, y: -20, width: 80, height: 80 }, { width: 100, height: 80 }))
      .toEqual({ x: 0, y: 0, width: 60, height: 60 })
    // 右下越界。
    expect(normalizeCropRect({ x: 90, y: 70, width: 40, height: 40 }, { width: 100, height: 80 }))
      .toEqual({ x: 90, y: 70, width: 10, height: 10 })
  })

  it('rejects zero-area and fully out-of-bounds rectangles', () => {
    expect(normalizeCropRect({ x: 10, y: 10, width: 0, height: 10 }, { width: 100, height: 80 })).toBeUndefined()
    expect(normalizeCropRect({ x: 10, y: 10, width: -20, height: 10 }, { width: 100, height: 80 })).toBeUndefined()
    expect(normalizeCropRect({ x: 200, y: 200, width: 20, height: 20 }, { width: 100, height: 80 })).toBeUndefined()
    expect(normalizeCropRect({ x: 100, y: 0, width: 20, height: 20 }, { width: 100, height: 80 })).toBeUndefined()
  })
})

describe('createCropPatches', () => {
  it('resizes the canvas, translates every layer (including group children) and trims guides', () => {
    const document = cropFixture()
    const before = JSON.stringify(document)
    const result = createCropPatches(document, { x: 20, y: 10, width: 40, height: 30 })
    expect(result.applied).toBe(true)
    expect(result.canvas).toEqual({ width: 40, height: 30 })
    expect(Array.isArray(result.patches)).toBe(true)
    // 纯函数：不修改输入文档。
    expect(JSON.stringify(document)).toBe(before)

    const cropped = applyDocumentPatches(document, result.patches as never)
    expect(cropped.canvas.width).toBe(40)
    expect(cropped.canvas.height).toBe(30)
    // 根层与组内子层都按文档空间平移。
    expect(cropped.layers.root!.transform.x).toBe(-10)
    expect(cropped.layers.root!.transform.y).toBe(10)
    expect(cropped.layers.group!.transform.x).toBe(10)
    expect(cropped.layers.group!.transform.y).toBe(30)
    expect(cropped.layers.child!.transform.x).toBe(40)
    expect(cropped.layers.child!.transform.y).toBe(60)
    // size / 资产 / 蒙版不变。
    expect(cropped.layers.root!.size).toEqual(document.layers.root!.size)
    expect(cropped.layers.child!.size).toEqual(document.layers.child!.size)
    expect(cropped.assets).toEqual(document.assets)
    expect(cropped.layers.root!.mask).toEqual(document.layers.root!.mask)
    // guides：左侧/下方越界移除，留下的按新原点平移。
    expect(cropped.guides.map((guide) => [guide.id, guide.position])).toEqual([['v2', 10], ['h1', 5]])
  })

  it('rejects in-place and fully out-of-bounds crops without emitting patches', () => {
    const document = cropFixture()
    const inPlace = createCropPatches(document, { x: 0, y: 0, width: 100, height: 80 })
    expect(inPlace.applied).toBe(false)
    expect(inPlace.reason).toBe('in-place')
    expect(inPlace.patches).toEqual([])
    const outside = createCropPatches(document, { x: 300, y: 300, width: 20, height: 20 })
    expect(outside.applied).toBe(false)
    expect(outside.reason).toBe('invalid')
    expect(outside.patches).toEqual([])
    expect(cropDocument(document, { x: 0, y: 0, width: 100, height: 80 })).toBe(document)
  })

  it('clamps a partially out-of-bounds rectangle before building patches', () => {
    const document = cropFixture()
    const result = createCropPatches(document, { x: -50, y: -10, width: 100, height: 60 })
    expect(result.applied).toBe(true)
    expect(result.rect).toEqual({ x: 0, y: 0, width: 50, height: 50 })
    const cropped = applyDocumentPatches(document, result.patches as never)
    expect(cropped.canvas.width).toBe(50)
    expect(cropped.canvas.height).toBe(50)
    expect(cropped.layers.root!.transform.x).toBe(10)
    expect(cropped.layers.root!.transform.y).toBe(20)
  })
})

describe('CROP-MOVE：框内拖拽移动与画布边界夹取', () => {
  const canvas = { width: 1280, height: 720 }

  it('moves the frame by the drag delta without changing its size', () => {
    const frame = { x: 300, y: 200, width: 400, height: 300 }
    expect(moveCropRect({ frame, delta: { x: 120, y: 80 }, canvas })).toEqual({ x: 420, y: 280, width: 400, height: 300 })
    expect(moveCropRect({ frame, delta: { x: -150, y: -100 }, canvas })).toEqual({ x: 150, y: 100, width: 400, height: 300 })
  })

  it('clamps the frame to every canvas edge', () => {
    const frame = { x: 300, y: 200, width: 400, height: 300 }
    expect(moveCropRect({ frame, delta: { x: 9999, y: 9999 }, canvas })).toEqual({ x: 880, y: 420, width: 400, height: 300 })
    expect(moveCropRect({ frame, delta: { x: -9999, y: -9999 }, canvas })).toEqual({ x: 0, y: 0, width: 400, height: 300 })
  })

  it('degenerates to the whole canvas when the frame is larger than the canvas', () => {
    expect(moveCropRect({
      frame: { x: 10, y: 10, width: 2000, height: 1000 },
      delta: { x: 50, y: 50 },
      canvas,
    })).toEqual({ x: 0, y: 0, width: 1280, height: 720 })
  })

  it('detects points inside the frame (bounds inclusive) and clamps drawing points', () => {
    const frame = { x: 100, y: 100, width: 200, height: 150 }
    expect(isPointInCropRect({ x: 100, y: 100 }, frame)).toBe(true)
    expect(isPointInCropRect({ x: 300, y: 250 }, frame)).toBe(true)
    expect(isPointInCropRect({ x: 99, y: 100 }, frame)).toBe(false)
    expect(isPointInCropRect({ x: 301, y: 250 }, frame)).toBe(false)
    expect(clampCropPoint({ x: -40, y: -20 }, canvas)).toEqual({ x: 0, y: 0 })
    expect(clampCropPoint({ x: 1400, y: 800 }, canvas)).toEqual({ x: 1280, y: 720 })
    expect(clampCropPoint({ x: 42, y: 42 }, canvas)).toEqual({ x: 42, y: 42 })
  })
})

describe('CROP-ASPECT：比例锁定（绘制过程与切换比例）', () => {
  const canvas = { width: 1280, height: 720 }

  it('constrains a drawn rect to the selected aspect, anchored at the drag start', () => {
    const square = constrainCropDrawToAspect({ start: { x: 100, y: 100 }, current: { x: 500, y: 300 }, aspect: 1, canvas })
    expect(square.width).toBeCloseTo(square.height, 0)
    expect(square.x).toBeCloseTo(100, 0)
    expect(square.y).toBeCloseTo(100, 0)
    const wide = constrainCropDrawToAspect({ start: { x: 100, y: 100 }, current: { x: 580, y: 300 }, aspect: 16 / 9, canvas })
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 2)
    // 向上/左拖拽时保持起始点为锚点。
    const upLeft = constrainCropDrawToAspect({ start: { x: 600, y: 400 }, current: { x: 300, y: 350 }, aspect: 1, canvas })
    expect(upLeft.x + upLeft.width).toBeCloseTo(600, 0)
    expect(upLeft.y + upLeft.height).toBeCloseTo(400, 0)
    // 画布边界：起点靠近右下角时整体缩小以保持比例并留在画布内。
    const clamped = constrainCropDrawToAspect({ start: { x: 1200, y: 650 }, current: { x: 1279, y: 719 }, aspect: 16 / 9, canvas })
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(1280)
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(720)
    expect(clamped.width / clamped.height).toBeCloseTo(16 / 9, 2)
  })

  it('re-fits an existing frame to the selected aspect without leaving the canvas', () => {
    const square = constrainCropRectToAspect({ rect: { x: 100, y: 100, width: 400, height: 200 }, aspect: 1, canvas })
    expect(square.width).toBeCloseTo(square.height, 0)
    const wide = constrainCropRectToAspect({ rect: { x: 100, y: 100, width: 400, height: 400 }, aspect: 16 / 9, canvas })
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 2)
    const edge = constrainCropRectToAspect({ rect: { x: 1100, y: 600, width: 300, height: 100 }, aspect: 1, canvas })
    expect(edge.x).toBeGreaterThanOrEqual(0)
    expect(edge.y).toBeGreaterThanOrEqual(0)
    expect(edge.x + edge.width).toBeLessThanOrEqual(1280)
    expect(edge.y + edge.height).toBeLessThanOrEqual(720)
    expect(edge.width).toBeCloseTo(edge.height, 0)
    // 画布已被裁成正方形后切 16:9：必须**等比缩小**（500×281），不能只裁宽度导致比例错误。
    const smallCanvas = { width: 500, height: 500 }
    const shrunk = constrainCropRectToAspect({ rect: { x: 120, y: 100, width: 380, height: 380 }, aspect: 16 / 9, canvas: smallCanvas })
    expect(shrunk.width / shrunk.height).toBeCloseTo(16 / 9, 1)
    expect(shrunk.x + shrunk.width).toBeLessThanOrEqual(500)
    expect(shrunk.y + shrunk.height).toBeLessThanOrEqual(500)
  })
})
