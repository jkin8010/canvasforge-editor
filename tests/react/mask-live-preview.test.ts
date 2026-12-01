import { describe, expect, it } from 'vitest'

import {
  compositeMaskPreviewOntoDocument,
  compositeMaskPreviewPixels,
  maskLuminanceToCoverage,
  maskPreviewRect,
  parseHexColor,
  resolveBackdropColor,
} from '../../src/react/plugins/builtin/mask-live-preview-composite.js'

/**
 * MASK-LIVE-PREVIEW-01 golden：合成（RGB 不变 / Alpha = source × mask 亮度）与 viewport 对齐矩形。
 */

const sourcePixel = (rgb: [number, number, number], alpha = 255): Uint8ClampedArray =>
  new Uint8ClampedArray([rgb[0], rgb[1], rgb[2], alpha])

const maskPixel = (gray: number, alpha = 255): Uint8ClampedArray =>
  new Uint8ClampedArray([gray, gray, gray, alpha])

describe('mask live preview composite', () => {
  it('keeps source RGB and multiplies alpha by the mask luminance', () => {
    const output = compositeMaskPreviewPixels(
      new Uint8ClampedArray([...sourcePixel([200, 100, 50])]),
      new Uint8ClampedArray([...maskPixel(255)]),
    )
    expect([output[0], output[1], output[2], output[3]]).toEqual([200, 100, 50, 255])

    const half = compositeMaskPreviewPixels(
      new Uint8ClampedArray([...sourcePixel([200, 100, 50])]),
      new Uint8ClampedArray([...maskPixel(128)]),
    )
    expect([half[0], half[1], half[2]]).toEqual([200, 100, 50])
    expect(half[3]).toBe(Math.round((255 * 128) / 255))

    const black = compositeMaskPreviewPixels(
      new Uint8ClampedArray([...sourcePixel([200, 100, 50])]),
      new Uint8ClampedArray([...maskPixel(0)]),
    )
    expect(black[3]).toBe(0)
  })

  it('honours the mask inverted flag and the mask alpha channel', () => {
    expect(maskLuminanceToCoverage(maskPixel(0), 0, true)).toBe(255)
    expect(maskLuminanceToCoverage(maskPixel(255), 0, true)).toBe(0)
    // mask alpha 0 ⇒ 覆盖度 0（透明 mask 不裁剪原图）
    expect(maskLuminanceToCoverage(maskPixel(255, 0), 0, false)).toBe(0)
  })

  it('aligns the overlay rect with the mask editor viewport zoom/pan', () => {
    const rect = maskPreviewRect({
      zoom: 0.5, panX: 12, panY: 24,
      documentWidth: 800, documentHeight: 600,
      viewportRect: { left: 100, top: 200 },
      bodyRect: { left: 40, top: 60 },
    })
    expect(rect).toEqual({ x: 72, y: 164, width: 400, height: 300 })
    // 非法 zoom 退回 1，且尺寸至少 1px
    expect(maskPreviewRect({ zoom: 0, panX: 0, panY: 0, documentWidth: 0, documentHeight: 0, viewportRect: { left: 0, top: 0 }, bodyRect: { left: 0, top: 0 } }))
      .toEqual({ x: 0, y: 0, width: 1, height: 1 })
  })
})

describe('MASK-PREVIEW-02 backdrop', () => {
  it('composites onto black and white backdrops using source-over', () => {
    // 1×1 像素：原图纯红不透明，Mask 全白 ⇒ 完全可见。
    const opaqueRed = Uint8ClampedArray.from([255, 0, 0, 255])
    const whiteMask = Uint8ClampedArray.from([255, 255, 255, 255])

    const onBlack = compositeMaskPreviewPixels(opaqueRed, whiteMask, false, { mode: 'black' })
    expect([...onBlack]).toEqual([255, 0, 0, 255])

    // Mask 全黑 ⇒ 主体不可见，露出底色。
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    const hiddenOnBlack = compositeMaskPreviewPixels(opaqueRed, blackMask, false, { mode: 'black' })
    expect([...hiddenOnBlack]).toEqual([0, 0, 0, 255])
    const hiddenOnWhite = compositeMaskPreviewPixels(opaqueRed, blackMask, false, { mode: 'white' })
    expect([...hiddenOnWhite]).toEqual([255, 255, 255, 255])
  })

  it('blends half coverage halfway toward the backdrop', () => {
    const opaqueRed = Uint8ClampedArray.from([255, 0, 0, 255])
    // 灰度 128 ≈ 半覆盖。
    const halfMask = Uint8ClampedArray.from([128, 128, 128, 255])
    const blended = compositeMaskPreviewPixels(opaqueRed, halfMask, false, { mode: 'white' })
    // R 保持高、G/B 被白色抬起，且 Alpha 填充为不透明。
    expect(blended[0]).toBeGreaterThan(100)
    expect(blended[1]).toBeGreaterThan(100)
    expect(blended[3]).toBe(255)
  })

  it('keeps transparency when the backdrop is transparent or document', () => {
    const opaqueRed = Uint8ClampedArray.from([255, 0, 0, 255])
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    for (const mode of ['transparent', 'document'] as const) {
      const result = compositeMaskPreviewPixels(opaqueRed, blackMask, false, { mode })
      expect(result[3], `${mode} must keep alpha`).toBe(0)
    }
  })

  it('parses 3- and 6-digit hex colours and rejects garbage', () => {
    expect(parseHexColor('#f00')).toEqual([255, 0, 0])
    expect(parseHexColor('#00ff00')).toEqual([0, 255, 0])
    expect(parseHexColor('not-a-colour')).toBeUndefined()
    expect(parseHexColor(undefined)).toBeUndefined()
  })

  it('does not silently substitute black when a custom colour is unparseable', () => {
    // 解析失败时必须退回"保留透明"，而不是悄悄用黑色填充。
    expect(resolveBackdropColor({ mode: 'custom-color', color: 'oops' })).toBeUndefined()
    const opaqueRed = Uint8ClampedArray.from([255, 0, 0, 255])
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    const result = compositeMaskPreviewPixels(opaqueRed, blackMask, false, { mode: 'custom-color', color: 'oops' })
    expect(result[3]).toBe(0)
  })
})

describe('MASK-PREVIEW-02 document compositing', () => {
  it('shows the background layer where the mask cuts the subject away', () => {
    // 前景纯红不透明，背景纯蓝不透明；Mask 全黑 ⇒ 全部抠掉，应看到蓝色。
    const foreground = Uint8ClampedArray.from([255, 0, 0, 255])
    const background = Uint8ClampedArray.from([0, 0, 255, 255])
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    const result = compositeMaskPreviewOntoDocument(foreground, blackMask, background)
    expect([...result]).toEqual([0, 0, 255, 255])
  })

  it('shows the foreground where the mask keeps it', () => {
    const foreground = Uint8ClampedArray.from([255, 0, 0, 255])
    const background = Uint8ClampedArray.from([0, 0, 255, 255])
    const whiteMask = Uint8ClampedArray.from([255, 255, 255, 255])
    const result = compositeMaskPreviewOntoDocument(foreground, whiteMask, background)
    expect([...result]).toEqual([255, 0, 0, 255])
  })

  it('blends partially kept pixels toward the background', () => {
    // 用**蓝色**背景才能验证混合方向：纯黑背景下 G/B 本来就是 0，看不出是否混合。
    const foreground = Uint8ClampedArray.from([255, 0, 0, 255])
    const background = Uint8ClampedArray.from([0, 0, 255, 255])
    const halfMask = Uint8ClampedArray.from([128, 128, 128, 255])
    const result = compositeMaskPreviewOntoDocument(foreground, halfMask, background)
    // 半透 ⇒ R 下降、B 抬升，且两者都在中间区间。
    expect(result[0]).toBeGreaterThan(50)
    expect(result[0]).toBeLessThan(220)
    expect(result[2]).toBeGreaterThan(30)
    expect(result[3]).toBe(255)
  })

  it('falls back to the previous behaviour without a background', () => {
    const foreground = Uint8ClampedArray.from([255, 0, 0, 255])
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    const withoutBackground = compositeMaskPreviewOntoDocument(foreground, blackMask, undefined)
    const legacy = compositeMaskPreviewPixels(foreground, blackMask)
    expect([...withoutBackground]).toEqual([...legacy])
  })

  it('ignores a background of the wrong size instead of painting a garbled image', () => {
    const foreground = Uint8ClampedArray.from([255, 0, 0, 255])
    const blackMask = Uint8ClampedArray.from([0, 0, 0, 255])
    const wrongSize = Uint8ClampedArray.from([0, 0, 255, 255, 0, 0, 0, 0])
    const result = compositeMaskPreviewOntoDocument(foreground, blackMask, wrongSize)
    expect(result.length).toBe(foreground.length)
  })
})
