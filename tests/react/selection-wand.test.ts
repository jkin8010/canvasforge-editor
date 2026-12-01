import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { createVectorLayerDataUrl, createVectorMaskedLayerDataUrl, projectedStrokeWidth } from '../../src/engine/leafer/vector-mask-svg.js'
import {
  WAND_CHUNK_BUDGET_MS,
  aaBandForTolerance,
  colorDistance,
  composeDocumentImage,
  composeLayerRgbaIntoDocument,
  describeWandCompositionScope,
  type WandRasterizer,
  coverageForDistance,
  createTransparentImage,
  premultipliedLinearColor,
  runMagicWand,
  sampleWandColor,
  srgbToLinear,
  type RgbaImage,
} from '../../src/react/selection/selection-wand.js'

/**
 * CUT-04 Golden：Magic Wand 的冻结颜色度量（线性 RGB + alpha 预乘）、透明规则、
 * tolerance 边界、AA 回落带、采样窗口、连通/非连续、隐藏层规则、合成顺序与变换、时间片分块。
 */

function imageOf(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y)
      const index = (y * width + x) * 4
      data[index] = r
      data[index + 1] = g
      data[index + 2] = b
      data[index + 3] = a
    }
  }
  return { width, height, data }
}

const RED = [255, 0, 0] as const
const GREEN = [0, 128, 0] as const

function documentWithLayers(): ReturnType<typeof createEmptyDocument> {
  const document = createEmptyDocument({ id: 'doc', name: 'Doc', width: 8, height: 8, background: '#ffffff' })
  document.assets.red = {
    id: 'red', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
  }
  document.assets.blue = {
    id: 'blue', kind: 'image', mimeType: 'image/png',
    source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
  }
  const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  document.layers.red = {
    id: 'red', name: 'Red', type: 'image', parentId: null, visible: true, locked: true,
    opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'red',
  }
  document.layers.blue = {
    id: 'blue', name: 'Blue', type: 'image', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 4, height: 4 }, transform: { ...transform, x: 2, y: 2 }, assetId: 'blue',
  }
  document.rootLayerIds = ['red', 'blue']
  return document
}

describe('frozen color metric (linear RGB + premultiplied alpha)', () => {
  it('converts sRGB to linear with the IEC piecewise curve', () => {
    expect(srgbToLinear(0)).toBe(0)
    expect(srgbToLinear(255)).toBe(1)
    // golden：sRGB 128 → linear ≈ 0.21586；sRGB 10 → ≈ 0.003035
    expect(srgbToLinear(128)).toBeCloseTo(0.21586, 5)
    expect(srgbToLinear(10)).toBeCloseTo(0.003035, 6)
  })

  it('computes the frozen euclidean distance over premultiplied linear RGBA', () => {
    const white = premultipliedLinearColor({ r: 255, g: 255, b: 255, a: 255 })
    const black = premultipliedLinearColor({ r: 0, g: 0, b: 0, a: 255 })
    // 255 * sqrt(3/4) ≈ 220.836
    expect(colorDistance(white, black)).toBeCloseTo(220.836, 3)
    expect(colorDistance(white, white)).toBe(0)
  })

  it('freezes the transparency rules', () => {
    const transparent = premultipliedLinearColor({ r: 255, g: 0, b: 0, a: 0 })
    const transparentOther = premultipliedLinearColor({ r: 0, g: 255, b: 0, a: 0 })
    const opaque = premultipliedLinearColor({ r: 255, g: 0, b: 0, a: 255 })
    // a=0 与 a=0 ⇒ 匹配（距离 0；RGB 噪声被 alpha 预乘消除）
    expect(colorDistance(transparent, transparentOther)).toBe(0)
    // a=0 与 a>0 ⇒ 不匹配
    expect(colorDistance(transparent, opaque)).toBe(Number.POSITIVE_INFINITY)
    // 近透明像素的 RGB 差异被预乘压小：a=1 时红色 vs 绿色距离极小
    const nearlyTransparentRed = premultipliedLinearColor({ r: 255, g: 0, b: 0, a: 1 })
    const nearlyTransparentGreen = premultipliedLinearColor({ r: 0, g: 255, b: 0, a: 1 })
    expect(colorDistance(nearlyTransparentRed, nearlyTransparentGreen)).toBeLessThan(4)
  })

  it('maps tolerance to the frozen AA falloff band', () => {
    expect(aaBandForTolerance(0)).toBe(1)
    expect(aaBandForTolerance(50)).toBe(5)
    expect(aaBandForTolerance(255)).toBe(26)
    // tolerance=50：≤50 ⇒ 255；52.5 ⇒ 128；≥55 ⇒ 0
    expect(coverageForDistance(50, 50, true)).toBe(255)
    expect(coverageForDistance(52.5, 50, true)).toBe(128)
    expect(coverageForDistance(55, 50, true)).toBe(0)
    // 关闭 AA ⇒ 硬边
    expect(coverageForDistance(50.5, 50, false)).toBe(0)
    expect(coverageForDistance(0, 0, true)).toBe(255)
    expect(coverageForDistance(0.5, 0, true)).toBe(128)
  })
})

describe('sampling windows (source pixels)', () => {
  it('averages the 3×3 and 5×5 windows in premultiplied linear space with clamped edges', () => {
    // 5×5：中心黑、其余白
    const image = imageOf(5, 5, (x, y) => (x === 2 && y === 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
    expect(sampleWandColor(image, { x: 2, y: 2 }, 'point')).toEqual({ r: 0, g: 0, b: 0, a: 1 })
    const average3 = sampleWandColor(image, { x: 2, y: 2 }, '3x3')
    // 8 白 + 1 黑 ⇒ 线性均值 = 8/9
    expect(average3.r).toBeCloseTo(8 / 9, 6)
    expect(average3.g).toBeCloseTo(8 / 9, 6)
    expect(average3.a).toBe(1)
    // 角落采样仍取完整 3×3（越界夹取），中心 (0,0) 窗口全是白 ⇒ 1
    const corner = sampleWandColor(image, { x: 0, y: 0 }, '3x3')
    expect(corner.r).toBeCloseTo(1, 6)
    const average5 = sampleWandColor(image, { x: 2, y: 2 }, '5x5')
    // 24 白 + 1 黑
    expect(average5.r).toBeCloseTo(24 / 25, 6)
  })
})

describe('contiguous flood fill vs global scan', () => {
  /** 7×7：左侧 2×2 红块、右侧 2×2 红块、其余绿；两块互不连通。 */
  function twoRedBlocks(): RgbaImage {
    return imageOf(7, 7, (x, y) => {
      const left = x >= 0 && x <= 1 && y >= 0 && y <= 1
      const right = x >= 5 && x <= 6 && y >= 5 && y <= 6
      return left || right ? [255, 0, 0, 255] : [0, 128, 0, 255]
    })
  }

  it('selects only the seed connected component when contiguous', async () => {
    const result = await runMagicWand({
      image: twoRedBlocks(),
      seed: { x: 0, y: 0 },
      options: { tolerance: 0, sample: 'point', source: 'this-layer', contiguous: true, antiAlias: false },
    })
    const coverage = result.coverage
    expect(coverage.coverage[0 * 7 + 0]).toBe(255)
    expect(coverage.coverage[1 * 7 + 1]).toBe(255)
    // 另一个同色块不连通 ⇒ 不选中
    expect(coverage.coverage[5 * 7 + 5]).toBe(0)
    expect(result.seedColor.a).toBe(1)
  })

  it('selects every matching pixel when not contiguous', async () => {
    const result = await runMagicWand({
      image: twoRedBlocks(),
      seed: { x: 0, y: 0 },
      options: { tolerance: 0, sample: 'point', source: 'this-layer', contiguous: false, antiAlias: false },
    })
    expect(result.coverage.coverage[0 * 7 + 0]).toBe(255)
    expect(result.coverage.coverage[5 * 7 + 5]).toBe(255)
    expect(result.coverage.coverage[3 * 7 + 3]).toBe(0)
  })

  it('keeps AA coverage inside the connected component band', async () => {
    // 左半红、右半绿；tolerance 0 + AA ⇒ 边界只选红侧，绿侧距离过大不进带
    const image = imageOf(4, 1, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 255, 0, 255]))
    const result = await runMagicWand({
      image,
      seed: { x: 0, y: 0 },
      options: { tolerance: 0, sample: 'point', source: 'this-layer', contiguous: true, antiAlias: true },
    })
    expect(result.coverage.coverage[0]).toBe(255)
    expect(result.coverage.coverage[2]).toBe(0)
  })
})

describe('document composition from the document model', () => {
  it('ignores hidden layers and keeps locked layers (frozen rule)', async () => {
    const document = documentWithLayers()
    const red = imageOf(8, 8, () => [255, 0, 0, 255])
    const blue = imageOf(4, 4, () => [0, 0, 255, 255])
    const visible = await composeDocumentImage({ document, images: new Map([['red', red], ['blue', blue]]) })
    // 蓝层在上（rootLayerIds 末尾）且可见 ⇒ 覆盖中心区域
    expect(Array.from(visible.image.data.slice((4 * 8 + 4) * 4, (4 * 8 + 4) * 4 + 4))).toEqual([0, 0, 255, 255])
    // 红色区域（蓝层覆盖之外）
    expect(Array.from(visible.image.data.slice((0 * 8 + 0) * 4, (0 * 8 + 0) * 4 + 4))).toEqual([255, 0, 0, 255])

    document.layers.blue!.visible = false
    const withHidden = await composeDocumentImage({ document, images: new Map([['red', red], ['blue', blue]]) })
    expect(Array.from(withHidden.image.data.slice((4 * 8 + 4) * 4, (4 * 8 + 4) * 4 + 4))).toEqual([255, 0, 0, 255])
    // 锁定层 red 仍参与合成
    expect(document.layers.red!.locked).toBe(true)
    expect(Array.from(withHidden.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
  })

  it('composes a single layer with translate, scale and flip (This Layer)', async () => {
    const document = documentWithLayers()
    const blue = imageOf(4, 4, (x) => (x < 2 ? [0, 0, 255, 255] : [0, 255, 0, 255]))
    const target = createTransparentImage(document.canvas.width, document.canvas.height)
    // 蓝层：4×4 资产，文档位置 (2,2)、scale 1 ⇒ 覆盖文档 [2,6)²。
    composeLayerRgbaIntoDocument({ document, layerId: 'blue', asset: blue, opacity: 1, target })
    expect(Array.from(target.data.slice((2 * 8 + 2) * 4, (2 * 8 + 2) * 4 + 4))).toEqual([0, 0, 255, 255])
    expect(Array.from(target.data.slice((2 * 8 + 4) * 4, (2 * 8 + 4) * 4 + 4))).toEqual([0, 255, 0, 255])
    // flipX 后同一点取镜像
    document.layers.blue!.transform.flipX = true
    const flipped = composeLayerRgbaIntoDocument({
      document, layerId: 'blue', asset: blue, opacity: 1,
      target: createTransparentImage(document.canvas.width, document.canvas.height),
    })
    // FIX-PIVOT-PARITY：Leafer 按左上原点翻转（不是中心镜像）：local x 映射到 doc x = 2 - x。
    // 因此可见区域移到文档 x [0,2)，x=2 不再被覆盖。
    expect(Array.from(flipped.data.slice((2 * 8 + 1) * 4, (2 * 8 + 1) * 4 + 4))).toEqual([0, 0, 255, 255])
    expect(Array.from(flipped.data.slice((2 * 8 + 2) * 4, (2 * 8 + 2) * 4 + 4))).toEqual([0, 0, 0, 0])
  })

  it('composes rotation (rendering allows rotation; only mask scope rejects it)', async () => {
    const document = documentWithLayers()
    document.layers.blue!.transform.rotation = 90
    const blue = imageOf(4, 4, () => [0, 0, 255, 255])
    const target = composeLayerRgbaIntoDocument({
      document, layerId: 'blue', asset: blue, opacity: 1,
      target: createTransparentImage(document.canvas.width, document.canvas.height),
    })
    // FIX-PIVOT-PARITY：左上原点旋转 90° ⇒ doc = (2 - y, 2 + x)，覆盖 doc x[0,2) × y[2,6)；
    // 中心 pivot 的旧断言 (4,4) 不再成立（渲染器同样以左上原点旋转）。
    expect(Array.from(target.data.slice((4 * 8 + 1) * 4, (4 * 8 + 1) * 4 + 4))).toEqual([0, 0, 255, 255])
    expect(Array.from(target.data.slice((4 * 8 + 4) * 4, (4 * 8 + 4) * 4 + 4))).toEqual([0, 0, 0, 0])
  })
})

describe('time-sliced execution (large images do not block the UI)', () => {
  it('yields in chunks for wand matching and compositing', async () => {
    expect(WAND_CHUNK_BUDGET_MS).toBe(8)
    let yields = 0
    let clock = 0
    const yieldControl = async (): Promise<void> => { yields += 1 }
    const now = (): number => { clock += 1; return clock }
    const image = imageOf(64, 64, () => [255, 0, 0, 255])
    const result = await runMagicWand({
      image,
      seed: { x: 0, y: 0 },
      options: { tolerance: 0, sample: 'point', source: 'this-layer', contiguous: false, antiAlias: false },
      yieldControl, now, chunkBudgetMs: 0,
    })
    expect(result.chunks).toBeGreaterThan(1)
    expect(yields).toBeGreaterThan(0)
    expect(result.coverage.coverage.filter((value) => value === 255)).toHaveLength(64 * 64)

    const document = documentWithLayers()
    const targetCompose = await composeDocumentImage({
      document,
      images: new Map([['red', imageOf(8, 8, () => [255, 0, 0, 255])]]),
      yieldControl: async () => undefined,
      now,
      chunkBudgetMs: 0,
    })
    expect(targetCompose.chunks).toBeGreaterThanOrEqual(1)
  })


/** 把文档背景设为透明（蒙版 alpha 语义单测用；背景行为由专门用例覆盖）。 */
function transparentBackground(document: ReturnType<typeof createEmptyDocument>): ReturnType<typeof createEmptyDocument> {
  ;(document.canvas as unknown as { background: unknown }).background = { kind: 'solid', color: 'transparent' }
  return document
}

describe('layer mask application in document composition (FIX-WAND-COMPOSE)', () => {
  function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
    return imageOf(width, height, () => rgba)
  }

  function maskedDocument(options: {
    readonly maskPixels: [number, number, number, number]
    readonly inverted?: boolean
    readonly enabled?: boolean
    readonly blendMode?: 'source-over' | 'multiply' | 'screen' | 'overlay' | 'hue' | 'saturation' | 'color' | 'luminosity'
    readonly opacity?: number
    readonly size?: { readonly width: number; readonly height: number }
  }) {
    const document = createEmptyDocument({ id: 'mask-doc', name: 'Mask', width: 8, height: 8, background: '#ffffff' })
    document.assets.red = {
      id: 'red', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
    }
    document.assets.mask = {
      id: 'mask', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
    }
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.subject = {
      id: 'subject', name: 'Subject', type: 'image', parentId: null, visible: true, locked: false,
      opacity: options.opacity ?? 1, blendMode: options.blendMode ?? 'source-over',
      size: options.size ?? { width: 8, height: 8 }, transform: { ...transform }, assetId: 'red',
      mask: { id: 'mask-ref', assetId: 'mask', inverted: options.inverted ?? false, enabled: options.enabled ?? true },
    }
    document.rootLayerIds = ['subject']
    const images = new Map<string, RgbaImage>([
      ['red', solid(8, 8, [255, 0, 0, 255])],
      ['mask', solid(8, 8, options.maskPixels)],
    ])
    return { document: transparentBackground(document), images }
  }

  it('mask-hidden pixels have zero alpha and are not selected by the wand', async () => {
    // 蒙版左半白（可见）、右半黑（被遮挡）；背景透明以单独验证 alpha 语义。
    const document = transparentBackground(createEmptyDocument({ id: 'mask-doc', name: 'Mask', width: 8, height: 8, background: '#ffffff' }))
    document.assets.red = { id: 'red', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    document.assets.mask = { id: 'mask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.subject = {
      id: 'subject', name: 'Subject', type: 'image', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'red',
      mask: { id: 'mask-ref', assetId: 'mask', inverted: false, enabled: true },
    }
    document.rootLayerIds = ['subject']
    const masked = imageOf(8, 8, (x) => (x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    const composed = await composeDocumentImage({
      document,
      images: new Map<string, RgbaImage>([['red', solid(8, 8, [255, 0, 0, 255])], ['mask', masked]]),
    })
    // 可见区 alpha=255（红），被遮挡区 alpha=0。
    expect(Array.from(composed.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
    expect(Array.from(composed.image.data.slice((0 * 8 + 7) * 4, (0 * 8 + 7) * 4 + 4))).toEqual([0, 0, 0, 0])
    // 魔棒（tolerance 0）从可见区出发：被遮挡区不得被选中。
    const wand = await runMagicWand({
      image: composed.image,
      seed: { x: 1, y: 4 },
      options: { tolerance: 0, sample: 'point', source: 'all-layers', contiguous: true, antiAlias: false },
    })
    expect(wand.coverage.coverage[4 * 8 + 1]).toBe(255)
    expect(wand.coverage.coverage[4 * 8 + 6]).toBe(0)
  })

  it('a partial (128) mask yields about 50% source alpha', async () => {
    const { document, images } = maskedDocument({ maskPixels: [128, 128, 128, 255] })
    const composed = await composeDocumentImage({ document, images })
    expect(Array.from(composed.image.data.slice(0, 4))).toEqual([255, 0, 0, 128])
  })

  it('honours inverted and enabled:false mask semantics', async () => {
    const invertedMask = maskedDocument({ maskPixels: [0, 0, 0, 255], inverted: true })
    const inverted = await composeDocumentImage({ document: invertedMask.document, images: invertedMask.images })
    expect(Array.from(inverted.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])

    const disabledMask = maskedDocument({ maskPixels: [0, 0, 0, 255], enabled: false })
    const disabled = await composeDocumentImage({ document: disabledMask.document, images: disabledMask.images })
    expect(Array.from(disabled.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
  })

  function blendedDocument(
    backdrop: [number, number, number, number],
    source: [number, number, number, number],
    blendMode: 'multiply' | 'screen' | 'overlay' | 'luminosity' | 'normal' | 'source-over',
    options: { readonly opacity?: number; readonly maskPixels?: [number, number, number, number] } = {},
  ) {
    const document = createEmptyDocument({ id: 'blend-doc', name: 'Blend', width: 8, height: 8, background: '#ffffff' })
    for (const id of ['bottom', 'top', 'mask']) {
      document.assets[id] = { id, kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    }
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    document.layers.bottom = { id: 'bottom', name: 'B', type: 'image', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'bottom' }
    document.layers.top = {
      id: 'top', name: 'T', type: 'image', parentId: null, visible: true, locked: false,
      opacity: options.opacity ?? 1, blendMode, size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'top',
      ...(options.maskPixels
        ? { mask: { id: 'mask-ref', assetId: 'mask', inverted: false, enabled: true } }
        : {}),
    }
    document.rootLayerIds = ['bottom', 'top']
    const images = new Map<string, RgbaImage>([
      ['bottom', solid(8, 8, backdrop)],
      ['top', solid(8, 8, source)],
      ...(options.maskPixels ? [['mask', solid(8, 8, options.maskPixels)] as const] : []),
    ])
    return { document, images }
  }

  async function blendedPixel(
    backdrop: [number, number, number, number],
    source: [number, number, number, number],
    blendMode: 'multiply' | 'screen' | 'overlay' | 'luminosity' | 'normal' | 'source-over',
    options?: { readonly opacity?: number; readonly maskPixels?: [number, number, number, number] },
  ): Promise<number[]> {
    const { document, images } = blendedDocument(backdrop, source, blendMode, options)
    const composed = await composeDocumentImage({ document, images })
    return Array.from(composed.image.data.slice(0, 4))
  }

  it('matches W3C separable blend goldens: multiply / screen / overlay', async () => {
    // multiply(red, green) = black；screen(red, green) = (255,128,0)；
    // overlay(backdrop gray 64, source gray 128)：cb<=0.5 ⇒ 2·cb·cs = 64。
    expect(await blendedPixel([0, 128, 0, 255], [255, 0, 0, 255], 'multiply')).toEqual([0, 0, 0, 255])
    expect(await blendedPixel([0, 128, 0, 255], [255, 0, 0, 255], 'screen')).toEqual([255, 128, 0, 255])
    expect(await blendedPixel([64, 64, 64, 255], [128, 128, 128, 255], 'overlay')).toEqual([64, 64, 64, 255])
  })

  it('matches a W3C non-separable (luminosity) golden', async () => {
    // luminosity(green backdrop, gray source): backdrop 绿 lum≈0.296 → 设成 0.5 → (52,180,52)。
    expect(await blendedPixel([0, 128, 0, 255], [128, 128, 128, 255], 'luminosity')).toEqual([52, 180, 52, 255])
  })

  it('combines blend + opacity + mask', async () => {
    // multiply → black，opacity 0.5，mask 128 ⇒ αs=(128/255)*0.5；αb=1 ⇒
    // Co=(1−αs)·Cb=(0,96,0)，αo=1。
    expect(await blendedPixel([0, 128, 0, 255], [255, 0, 0, 255], 'multiply', {
      opacity: 0.5,
      maskPixels: [128, 128, 128, 255],
    })).toEqual([0, 96, 0, 255])
  })

  it('treats normal and source-over identically', async () => {
    const normal = blendedDocument([30, 60, 90, 255], [200, 100, 50, 128], 'normal')
    const sourceOver = blendedDocument([30, 60, 90, 255], [200, 100, 50, 128], 'source-over')
    const a = await composeDocumentImage({ document: normal.document, images: normal.images })
    const b = await composeDocumentImage({ document: sourceOver.document, images: sourceOver.images })
    expect(Array.from(a.image.data)).toEqual(Array.from(b.image.data))
  })
})

describe('vector mask images in document composition (FIX-WAND-VECTOR-MASK)', () => {
  function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
    return imageOf(width, height, () => rgba)
  }

  function documentWithShapeMask(options: {
    readonly shapeVisible?: boolean
    readonly enabled?: boolean
    readonly inverted?: boolean
    readonly childImage?: boolean
  } = {}) {
    const document = createEmptyDocument({ id: 'vector-doc', name: 'Vector', width: 8, height: 8, background: '#ffffff' })
    document.assets.subject = {
      id: 'subject', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
    }
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
    const shape: Record<string, unknown> = {
      id: 'mask-shape', type: 'shape', shape: 'rectangle', name: 'Mask shape', parentId: null,
      visible: options.shapeVisible ?? true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 4, height: 8 }, transform: { ...transform, x: 0, y: 0 },
      fill: { kind: 'solid', color: '#ffffff' },
    }
    document.layers.subject = {
      id: 'subject', name: 'Subject', type: 'image', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...transform }, assetId: 'subject',
      mask: { id: 'mask-ref', sourceLayerId: 'mask-shape', inverted: options.inverted ?? false, enabled: options.enabled ?? true },
    } as never
    document.layers['mask-shape'] = shape as never
    document.rootLayerIds = ['subject', 'mask-shape']
    transparentBackground(document)
    if (options.childImage) {
      // 组内图像层（非 rootLayerIds）不属于 All Layers 合成：仅用于 scope 描述。
      document.layers['group-child'] = {
        ...(document.layers.subject as Record<string, unknown>),
        id: 'group-child', name: 'Group child', mask: undefined,
      } as never
    }
    return document
  }

  /** 左半白（可见）、右半黑（遮挡）的矢量蒙版投影像素。 */
  function vectorMaskPixels(): RgbaImage {
    return imageOf(8, 8, (x) => (x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
  }

  it('applies a vector mask image supplied by layerId: hidden pixels have alpha 0 and are not selected', async () => {
    const document = documentWithShapeMask()
    const composed = await composeDocumentImage({
      document,
      images: new Map([['subject', solid(8, 8, [255, 0, 0, 255])]]),
      maskImages: new Map([['subject', vectorMaskPixels()]]),
    })
    expect(Array.from(composed.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
    expect(Array.from(composed.image.data.slice((0 * 8 + 6) * 4, (0 * 8 + 6) * 4 + 4))).toEqual([0, 0, 0, 0])
    const wand = await runMagicWand({
      image: composed.image,
      seed: { x: 1, y: 4 },
      options: { tolerance: 0, sample: 'point', source: 'all-layers', contiguous: true, antiAlias: false },
    })
    expect(wand.coverage.coverage[4 * 8 + 1]).toBe(255)
    expect(wand.coverage.coverage[4 * 8 + 6]).toBe(0)
  })

  it('maskImages takes priority over a raster mask asset', async () => {
    const document = documentWithShapeMask()
    // 同时给出栅格蒙版资产（全黑 ⇒ 全遮挡）与 maskImages（全白 ⇒ 全可见）。
    document.assets.rasterMask = {
      id: 'rasterMask', kind: 'image', mimeType: 'image/png',
      source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8,
    }
    ;(document.layers.subject as unknown as { mask: Record<string, unknown> }).mask.assetId = 'rasterMask'
    const composed = await composeDocumentImage({
      document,
      images: new Map([
        ['subject', solid(8, 8, [255, 0, 0, 255])],
        ['rasterMask', solid(8, 8, [0, 0, 0, 255])],
      ]),
      maskImages: new Map([['subject', solid(8, 8, [255, 255, 255, 255])]]),
    })
    expect(Array.from(composed.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
  })

  it('honours inverted and enabled:false on vector masks', async () => {
    const invertedDoc = documentWithShapeMask({ inverted: true })
    const inverted = await composeDocumentImage({
      document: invertedDoc,
      images: new Map([['subject', solid(8, 8, [255, 0, 0, 255])]]),
      maskImages: new Map([['subject', vectorMaskPixels()]]),
    })
    // 左半被反相遮挡 ⇒ alpha 0；右半可见。
    expect(Array.from(inverted.image.data.slice(0, 4))).toEqual([0, 0, 0, 0])
    expect(Array.from(inverted.image.data.slice((0 * 8 + 6) * 4, (0 * 8 + 6) * 4 + 4))).toEqual([255, 0, 0, 255])

    const disabledDoc = documentWithShapeMask({ enabled: false })
    const disabled = await composeDocumentImage({
      document: disabledDoc,
      images: new Map([['subject', solid(8, 8, [255, 0, 0, 255])]]),
      maskImages: new Map([['subject', vectorMaskPixels()]]),
    })
    expect(Array.from(disabled.image.data.slice(0, 4))).toEqual([255, 0, 0, 255])
    expect(Array.from(disabled.image.data.slice((0 * 8 + 6) * 4, (0 * 8 + 6) * 4 + 4))).toEqual([255, 0, 0, 255])
  })

  it('describeWandCompositionScope reports the full visible composition (only missing assets are excluded)', () => {
    const pureImages = createEmptyDocument({ id: 'pure', name: 'Pure', width: 8, height: 8, background: '#ffffff' })
    pureImages.assets.subject = { id: 'subject', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
    pureImages.layers.subject = {
      id: 'subject', type: 'image', name: 'S', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 8, height: 8 },
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } },
      assetId: 'subject',
    } as never
    pureImages.rootLayerIds = ['subject']
    expect(describeWandCompositionScope(pureImages)).toEqual({
      imageLayers: 1, groupLayers: 0, shapeTextLayers: 0, unresolvedImageLayers: 0, hasExcludedContent: false,
    })

    const withContent = documentWithShapeMask()
    expect(describeWandCompositionScope(withContent)).toEqual({
      imageLayers: 1, groupLayers: 0, shapeTextLayers: 1, unresolvedImageLayers: 0, hasExcludedContent: false,
    })

    const missingAsset = createEmptyDocument({ id: 'missing', name: 'Missing', width: 8, height: 8, background: '#ffffff' })
    missingAsset.layers.subject = { ...(pureImages.layers.subject as object), assetId: 'nope' } as never
    missingAsset.rootLayerIds = ['subject']
    expect(describeWandCompositionScope(missingAsset)).toMatchObject({ unresolvedImageLayers: 1, hasExcludedContent: true })
  })
})
})

describe('full visible composition: groups, inherited masks and shape/text (FIX-WAND-FULL-COMPOSITE)', () => {
  const TRANSFORM = {
    x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
    flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  }

  function solidImage(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
    return imageOf(width, height, () => rgba)
  }

  function baseLayer(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id, type: 'image', name: id, parentId: null, visible: true, locked: false, opacity: 1,
      blendMode: 'source-over', size: { width: 2, height: 2 },
      transform: { ...TRANSFORM }, ...overrides,
    }
  }

  function imageAsset(id: string) {
    return { id, kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
  }

  function createGroupedDocument(): ReturnType<typeof createEmptyDocument> {
    const document = createEmptyDocument({ id: 'group-doc', name: 'Group', width: 8, height: 8, background: '#ffffff' })
    document.assets.blue = imageAsset('blue')
    document.assets.red = imageAsset('red')
    document.assets.groupMask = imageAsset('groupMask')
    // 根级蓝底 8×8
    document.layers.blue = baseLayer('blue', { type: 'image', assetId: 'blue', size: { width: 8, height: 8 } }) as never
    // 组（平移 0）：组内红色 2×2 位于文档 (2,2)
    document.layers.group = baseLayer('group', {
      type: 'group', childIds: ['red'], size: { width: 8, height: 8 },
      mask: { id: 'group-mask-ref', assetId: 'groupMask', inverted: false, enabled: true },
    }) as never
    document.layers.red = baseLayer('red', { type: 'image', assetId: 'red', parentId: 'group', transform: { ...TRANSFORM, x: 2, y: 2 } }) as never
    document.rootLayerIds = ['blue', 'group']
    return document
  }

  function pixelAt(image: RgbaImage, x: number, y: number): number[] {
    const index = (y * image.width + x) * 4
    return Array.from(image.data.slice(index, index + 4))
  }

  const GROUP_IMAGES = (): Map<string, RgbaImage> => new Map([
    ['blue', solidImage(8, 8, [0, 0, 255, 255])],
    ['red', solidImage(2, 2, [255, 0, 0, 255])],
  ])

  it('composes group children recursively at their document positions', async () => {
    const document = createGroupedDocument()
    const composed = await composeDocumentImage({ document, images: GROUP_IMAGES() })
    expect(pixelAt(composed.image, 3, 3)).toEqual([255, 0, 0, 255])
    expect(pixelAt(composed.image, 0, 0)).toEqual([0, 0, 255, 255])
    expect(pixelAt(composed.image, 7, 7)).toEqual([0, 0, 255, 255])
  })

  it('inherits the group raster mask to children and lets a child mask override it', async () => {
    const document = createGroupedDocument()
    // 组 mask：左半可见（白）/右半遮挡（黑），拉伸到子层资产尺寸（2×2）后左半可见。
    const groupMask = imageOf(2, 2, (x) => (x < 1 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    const images = GROUP_IMAGES()
    images.set('groupMask', groupMask)
    const composed = await composeDocumentImage({ document, images })
    // 子层覆盖文档 (2,2)-(4,4)：左列可见红、右列被组 mask 遮挡露出蓝底。
    expect(pixelAt(composed.image, 2, 2)).toEqual([255, 0, 0, 255])
    expect(pixelAt(composed.image, 3, 2)).toEqual([0, 0, 255, 255])

    // 子层自带 mask 时优先于继承的组 mask（全遮挡 ⇒ 露出蓝底）。
    const childMask = solidImage(2, 2, [0, 0, 0, 255])
    ;(document.layers.red as unknown as { mask: Record<string, unknown> }).mask = {
      id: 'child-mask-ref', assetId: 'childMask', inverted: false, enabled: true,
    }
    images.set('childMask', childMask)
    const overridden = await composeDocumentImage({ document, images })
    expect(pixelAt(overridden.image, 2, 2)).toEqual([0, 0, 255, 255])
  })

  it('applies group opacity and blend mode to the composited group result', async () => {
    const document = createGroupedDocument()
    const group = document.layers.group as unknown as Record<string, unknown>
    group.opacity = 0.5
    const composed = await composeDocumentImage({ document, images: GROUP_IMAGES() })
    // 红 50% over 蓝：0.5*红 + 0.5*蓝 = (128,0,128)。
    expect(pixelAt(composed.image, 3, 3)).toEqual([128, 0, 128, 255])

    group.opacity = 1
    group.blendMode = 'multiply'
    const multiplied = await composeDocumentImage({ document, images: GROUP_IMAGES() })
    // multiply(红, 蓝) = 黑。
    expect(pixelAt(multiplied.image, 3, 3)).toEqual([0, 0, 0, 255])
  })

  it('composes nested groups in childIds order', async () => {
    const document = createGroupedDocument()
    // 在组内再套一个组（inner），inner 内放绿色块覆盖红色右半。
    document.assets.green = imageAsset('green')
    document.layers.inner = baseLayer('inner', { type: 'group', childIds: ['green'], parentId: 'group', size: { width: 8, height: 8 } }) as never
    document.layers.green = baseLayer('green', {
      type: 'image', assetId: 'green', parentId: 'inner', size: { width: 1, height: 1 }, transform: { ...TRANSFORM, x: 3, y: 3 },
    }) as never
    ;(document.layers.group as unknown as { childIds: string[] }).childIds = ['red', 'inner']
    const images = GROUP_IMAGES()
    images.set('green', solidImage(1, 1, [0, 255, 0, 255]))
    const composed = await composeDocumentImage({ document, images })
    // 红色块 (2,2)-(4,4) 先画，绿色 1×1 在 (3,3) 后画 ⇒ 覆盖该像素。
    expect(pixelAt(composed.image, 2, 2)).toEqual([255, 0, 0, 255])
    expect(pixelAt(composed.image, 3, 3)).toEqual([0, 255, 0, 255])
  })

  function fakeRasterizer(color: [number, number, number, number]): WandRasterizer {
    return {
      rasterizeShape: (layer) => solidImage(Math.max(1, Math.round(layer.size.width)), Math.max(1, Math.round(layer.size.height)), color),
      rasterizeText: (layer) => solidImage(Math.max(1, Math.round(layer.size.width)), Math.max(1, Math.round(layer.size.height)), color),
    }
  }

  it('composes root shape and text layers through the injected rasterizer', async () => {
    const document = createEmptyDocument({ id: 'shape-doc', name: 'Shape', width: 8, height: 8, background: '#ffffff' })
    document.assets.blue = imageAsset('blue')
    document.layers.blue = baseLayer('blue', { type: 'image', assetId: 'blue', size: { width: 8, height: 8 } }) as never
    document.layers.shape = baseLayer('shape', {
      type: 'shape', shape: 'rectangle', fill: { kind: 'solid', color: '#e02020' },
      size: { width: 2, height: 2 }, transform: { ...TRANSFORM, x: 2, y: 2 },
    }) as never
    document.layers.text = baseLayer('text', {
      type: 'text', text: 'T', fontFamily: 'Arial', fontSize: 8, align: 'left',
      fill: { kind: 'solid', color: '#20a020' }, size: { width: 2, height: 2 },
      transform: { ...TRANSFORM, x: 5, y: 5 },
    }) as never
    document.rootLayerIds = ['blue', 'shape', 'text']
    const images = new Map([['blue', solidImage(8, 8, [0, 0, 255, 255])]])
    const composed = await composeDocumentImage({
      document,
      images,
      rasterizer: {
        rasterizeShape: () => solidImage(2, 2, [224, 32, 32, 255]),
        rasterizeText: () => solidImage(2, 2, [32, 160, 32, 255]),
      },
    })
    expect(pixelAt(composed.image, 2, 2)).toEqual([224, 32, 32, 255])
    expect(pixelAt(composed.image, 5, 5)).toEqual([32, 160, 32, 255])
    expect(pixelAt(composed.image, 0, 0)).toEqual([0, 0, 255, 255])
  })

  it('This Layer keeps ancestor transforms and masks for a nested image layer', async () => {
    const document = createGroupedDocument()
    const group = document.layers.group as unknown as Record<string, unknown>
    group.mask = undefined
    const composed = await composeDocumentImage({
      document,
      images: GROUP_IMAGES(),
      layerIds: ['red'],
    })
    // 只合成 red（2×2 于 2,2），其它透明。
    expect(pixelAt(composed.image, 3, 3)).toEqual([255, 0, 0, 255])
    expect(pixelAt(composed.image, 0, 0)).toEqual([0, 0, 0, 0])
  })
})

describe('canvas background and shape/text masks (FIX-WAND-PARITY-GAPS)', () => {
  const TRANSFORM = {
    x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0,
    flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 },
  }
  function solidImage(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
    return imageOf(width, height, () => rgba)
  }
  function pixelAt(image: RgbaImage, x: number, y: number): number[] {
    const index = (y * image.width + x) * 4
    return Array.from(image.data.slice(index, index + 4))
  }
  function imageAsset(id: string) {
    return { id, kind: 'image' as const, mimeType: 'image/png', source: { kind: 'data' as const, data: 'data:image/png;base64,AA==' }, width: 8, height: 8 }
  }
  function backgroundDocument(background: string): ReturnType<typeof createEmptyDocument> {
    const document = createEmptyDocument({ id: 'bg-doc', name: 'BG', width: 8, height: 8, background })
    document.assets.red = imageAsset('red')
    document.layers.red = {
      id: 'red', type: 'image', name: 'R', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 2, height: 2 },
      transform: { ...TRANSFORM, x: 2, y: 2 }, assetId: 'red',
    } as never
    document.rootLayerIds = ['red']
    return document
  }

  it('fills All Layers with the solid canvas background before compositing', async () => {
    const document = backgroundDocument('#ffffff')
    const composed = await composeDocumentImage({ document, images: new Map([['red', solidImage(2, 2, [255, 0, 0, 255])]]) })
    // 空白区 = 背景白（alpha 255）；图层覆盖区仍是红。
    expect(pixelAt(composed.image, 0, 0)).toEqual([255, 255, 255, 255])
    expect(pixelAt(composed.image, 2, 2)).toEqual([255, 0, 0, 255])
    // 魔棒点空白区能选中背景（不是空选区），且不会串到红色区域。
    const wand = await runMagicWand({
      image: composed.image,
      seed: { x: 0, y: 0 },
      options: { tolerance: 0, sample: 'point', source: 'all-layers', contiguous: true, antiAlias: false },
    })
    expect(wand.coverage.coverage[0]).toBe(255)
    expect(wand.coverage.coverage[2 * 8 + 2]).toBe(0)
  })

  it('does not fill the background for This Layer', async () => {
    const document = backgroundDocument('#ffffff')
    const composed = await composeDocumentImage({
      document,
      images: new Map([['red', solidImage(2, 2, [255, 0, 0, 255])]]),
      layerIds: ['red'],
    })
    expect(pixelAt(composed.image, 0, 0)).toEqual([0, 0, 0, 0])
    expect(pixelAt(composed.image, 2, 2)).toEqual([255, 0, 0, 255])
  })

  it('a shape with a vector mask uses the renderer-identical masked layer image', async () => {
    const document = backgroundDocument('#ffffff')
    ;(document.layers.red as unknown as { visible: boolean }).visible = false
    document.layers.shape = {
      id: 'shape', type: 'shape', shape: 'rectangle', name: 'S', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 2, height: 2 },
      transform: { ...TRANSFORM, x: 2, y: 2 }, fill: { kind: 'solid', color: '#2050e0' },
      mask: { id: 'm', sourceLayerId: 'mask-shape', inverted: false, enabled: true },
    } as never
    document.layers['mask-shape'] = {
      id: 'mask-shape', type: 'shape', shape: 'rectangle', name: 'MS', parentId: null, visible: false,
      locked: false, opacity: 1, blendMode: 'source-over', size: { width: 1, height: 2 },
      transform: { ...TRANSFORM, x: 2, y: 2 }, fill: { kind: 'solid', color: '#ffffff' },
    } as never
    document.rootLayerIds = ['shape', 'mask-shape']
    // 已蒙版内容：左半不透明蓝、右半透明（被 mask 遮挡）。
    const maskedContent = imageOf(2, 2, (x) => (x === 0 ? [32, 80, 224, 255] : [0, 0, 0, 0]))
    const composed = await composeDocumentImage({
      document,
      images: new Map(),
      layerImages: new Map([['shape', maskedContent]]),
    })
    expect(pixelAt(composed.image, 2, 2)).toEqual([32, 80, 224, 255])
    // 遮挡区 = 背景白（不会被 shape 颜色污染）。
    expect(pixelAt(composed.image, 3, 2)).toEqual([255, 255, 255, 255])

    // 透明背景下遮挡区 alpha=0，且魔棒从可见区出发选不中遮挡区。
    ;(document.canvas as unknown as { background: unknown }).background = { kind: 'solid', color: 'transparent' }
    const transparent = await composeDocumentImage({
      document,
      images: new Map(),
      layerImages: new Map([['shape', maskedContent]]),
    })
    expect(pixelAt(transparent.image, 3, 2)).toEqual([0, 0, 0, 0])
    const wand = await runMagicWand({
      image: transparent.image,
      seed: { x: 2, y: 2 },
      options: { tolerance: 0, sample: 'point', source: 'all-layers', contiguous: true, antiAlias: false },
    })
    expect(wand.coverage.coverage[2 * 8 + 2]).toBe(255)
    expect(wand.coverage.coverage[2 * 8 + 3]).toBe(0)
  })

  it('renders inverted shape/text masks as the inverse of the same projection', () => {
    const target = {
      id: 'target', type: 'shape', shape: 'rectangle', name: 'T', parentId: null, visible: true, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 4, height: 4 },
      transform: { ...TRANSFORM }, fill: { kind: 'solid', color: '#2050e0' },
    } as never
    const source = {
      id: 'source', type: 'shape', shape: 'rectangle', name: 'S', parentId: null, visible: false, locked: false,
      opacity: 1, blendMode: 'source-over', size: { width: 2, height: 4 },
      transform: { ...TRANSFORM }, fill: { kind: 'solid', color: '#ffffff' },
    } as never
    const regular = decodeURIComponent(createVectorMaskedLayerDataUrl(target, source, false)!.split(',').slice(1).join(','))
    const inverted = decodeURIComponent(createVectorMaskedLayerDataUrl(target, source, true)!.split(',').slice(1).join(','))
    expect(regular).toContain('<rect width="100%" height="100%" fill="black"/>')
    expect(regular).toContain('fill="white"')
    expect(inverted).toContain('<rect width="100%" height="100%" fill="white"/>')
    expect(inverted).toContain('fill="black"')
  })
})

describe('group mask inheritance for shape/text children (FIX-GROUP-MASK)', () => {
  const TRANSFORM = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const rasterizer: WandRasterizer = {
    rasterizeShape: () => imageOf(2, 2, () => [224, 80, 32, 255]),
    rasterizeText: () => imageOf(2, 2, () => [32, 32, 32, 255]),
  }
  function maskedDocument(): ReturnType<typeof createEmptyDocument> {
    const document = createEmptyDocument({ id: 'group-mask-doc', name: 'Group mask', width: 8, height: 8, background: '#ffffff' })
    document.canvas.background = { kind: 'solid', color: 'transparent' } as never
    document.assets.groupMask = { id: 'groupMask', kind: 'image', mimeType: 'image/png', source: { kind: 'data', data: 'data:image/png;base64,AA==' }, width: 4, height: 4 }
    document.assets.maskShape = { id: 'maskShape', kind: 'image', mimeType: 'image/svg+xml', source: { kind: 'data', data: 'data:image/svg+xml,%3Csvg%2F%3E' }, width: 4, height: 4 }
    document.layers.maskShape = {
      id: 'maskShape', type: 'shape', shape: 'rectangle', name: 'mask source', parentId: null,
      visible: false, locked: false, opacity: 1, blendMode: 'source-over', size: { width: 2, height: 4 },
      transform: { ...TRANSFORM }, fill: { kind: 'solid', color: '#ffffff' },
    } as never
    document.layers.group = {
      id: 'group', type: 'group', name: 'group', parentId: null, visible: true, locked: false, opacity: 1,
      blendMode: 'source-over', size: { width: 8, height: 8 }, transform: { ...TRANSFORM }, childIds: ['child'],
      mask: { id: 'group-mask-ref', assetId: 'groupMask', inverted: false, enabled: true },
    } as never
    document.layers.child = {
      id: 'child', type: 'shape', shape: 'rectangle', name: 'child', parentId: 'group', visible: true,
      locked: false, opacity: 1, blendMode: 'source-over', size: { width: 2, height: 2 },
      transform: { ...TRANSFORM, x: 2, y: 2 }, fill: { kind: 'solid', color: '#e05020' },
    } as never
    document.rootLayerIds = ['group', 'maskShape']
    return document
  }
  it('applies a group raster mask to a shape child (hidden pixels stay transparent)', async () => {
    const document = maskedDocument()
    const mask = imageOf(8, 8, (x) => (x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    const composed = await composeDocumentImage({
      document,
      images: new Map([['groupMask', mask]]),
      rasterizer,
    })
    const pixel = (x: number, y: number) => Array.from(composed.image.data.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4))
    expect(pixel(2, 2)).toEqual([224, 80, 32, 255])
    expect(pixel(3, 2)).toEqual([0, 0, 0, 0])
  })

  it('applies a group vector mask to a text child and keeps the child own mask first', async () => {
    const document = maskedDocument()
    document.layers.child = {
      id: 'child', type: 'text', text: 'TXT', fontFamily: 'sans-serif', fontSize: 2, align: 'left',
      name: 'child', parentId: 'group', visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 2, height: 2 }, transform: { ...TRANSFORM, x: 2, y: 2 }, fill: { kind: 'solid', color: '#101010' },
      mask: { id: 'own-mask-ref', sourceLayerId: 'maskShape', inverted: false, enabled: true },
    } as never
    const groupMask = imageOf(8, 8, (x) => (x < 4 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    const composed = await composeDocumentImage({
      document,
      images: new Map([['groupMask', groupMask]]),
      maskImages: new Map([['child', groupMask]]),
      rasterizer,
    })
    const pixel = (x: number, y: number) => Array.from(composed.image.data.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4))
    // 子层自身 mask（此处与组 mask 同为左半可见）优先 ⇒ 右侧隐藏。
    expect(pixel(2, 2)).toEqual([32, 32, 32, 255])
    expect(pixel(3, 2)).toEqual([0, 0, 0, 0])
  })
})

describe('vector projections keep shape strokes (FIX-GROUP-MASK)', () => {
  const TRANSFORM = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, flipX: false, flipY: false, pivot: { x: 0.5, y: 0.5 } }
  const target: Extract<Parameters<typeof createVectorMaskedLayerDataUrl>[0], { type: 'shape' }> = {
    id: 'shape', type: 'shape', shape: 'rectangle', name: 'S', parentId: null, visible: true, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 20, height: 10 }, transform: { ...TRANSFORM },
    radius: 4, fill: { kind: 'solid', color: '#2050e0' }, stroke: { kind: 'solid', color: '#ffcc00' }, strokeWidth: 8,
  } as Extract<Parameters<typeof createVectorMaskedLayerDataUrl>[0], { type: 'shape' }>
  const source: Parameters<typeof createVectorMaskedLayerDataUrl>[1] = {
    id: 'source', type: 'shape', shape: 'rectangle', name: 'M', parentId: null, visible: false, locked: false,
    opacity: 1, blendMode: 'source-over', size: { width: 10, height: 10 }, transform: { ...TRANSFORM },
    fill: { kind: 'solid', color: '#ffffff' },
  }
  const decode = (url: string): string => decodeURIComponent(url.split(',').slice(1).join(','))

  it('outputs fill and scaled stroke for masked rect targets', () => {
    const regular = decode(createVectorMaskedLayerDataUrl(target, source, false)!)
    expect(regular).toContain('fill="#2050e0"')
    expect(regular).toContain('stroke="#ffcc00"')
    expect(regular).toContain('stroke-width="8"')
    expect(regular).toContain('rx="4"')
    // FIX-MASK-GEOMETRY：SVG 已是资产像素尺寸，Leafer 再应用 transform.scale ⇒
    // 这里不得再乘 scale（否则描边被二次放大）。
    const scaled = decode(createVectorMaskedLayerDataUrl({ ...target, transform: { ...TRANSFORM, scaleX: 1.5, scaleY: 1.5 } }, source, false)!)
    expect(scaled).toContain('stroke-width="8"')
    expect(projectedStrokeWidth(8, 400, 200)).toBe(16)
    expect(projectedStrokeWidth(8, 200, 200)).toBe(8)
    expect(projectedStrokeWidth(0, 200, 200)).toBeUndefined()
    expect(projectedStrokeWidth(undefined, 200, 200)).toBeUndefined()
    const noStroke = decode(createVectorMaskedLayerDataUrl({ ...target, strokeWidth: 0 }, source, false)!)
    expect(noStroke).not.toContain('stroke=')
  })

  it('creates an unmasked content projection for the raster-mask path', () => {
    const rect = decode(createVectorLayerDataUrl(target)!)
    expect(rect).toContain('fill="#2050e0"')
    expect(rect).toContain('stroke="#ffcc00"')
    expect(rect).toContain('stroke-width="8"')
    expect(rect).toContain('rx="4"')
    const ellipse = decode(createVectorLayerDataUrl({ ...target, shape: 'ellipse' })!)
    expect(ellipse).toContain('<ellipse')
    const text = decode(createVectorLayerDataUrl({
      id: 'text', type: 'text', text: 'WAND', fontFamily: 'sans-serif', fontSize: 8, align: 'left',
      name: 'T', parentId: null, visible: true, locked: false, opacity: 1, blendMode: 'source-over',
      size: { width: 20, height: 10 }, transform: { ...TRANSFORM }, fill: { kind: 'solid', color: '#101010' },
    } as unknown as Parameters<typeof createVectorLayerDataUrl>[0])!)
    expect(text).toContain('<text')
    expect(text).toContain('fill="#101010"')
  })
})
