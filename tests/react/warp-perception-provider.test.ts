/**
 * 感知驱动 Warp 候选（WARP-04 / E7.4）。
 *
 * 重点锁住三件事：
 * 1. 无掩码时必须**明确失败**，不能伪造一个看起来像模型结果的候选；
 * 2. 推导出的网格必须保持合法（不自交、不炸开）；
 * 3. 掩码坐标是归一化的，换算必须用源图尺寸。
 */

import { describe, expect, it, vi } from 'vitest'

import { validateLocalWarpDefinition } from '../../src/core/index.js'
import {
  createPerceptionWarpCandidateProvider,
  extractContourFeatures,
  isDensityChangeMeaningful,
  isValidWarpGrid,
  recommendGridDensity,
  fitGridToContour,
  type SegmentationTransport,
} from '../../src/react/warp/warp-perception-provider.js'
import type { WarpCandidateRequest } from '../../src/react/warp/warp-candidate-provider.js'

const SOURCE = { width: 400, height: 300 }

function request(overrides: Partial<WarpCandidateRequest> = {}): WarpCandidateRequest {
  const columns = 3
  const rows = 3
  const controlPoints = []
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      controlPoints.push({
        id: `grid:${column}:${row}`,
        position: {
          x: (column / (columns - 1)) * SOURCE.width,
          y: (row / (rows - 1)) * SOURCE.height,
        },
      })
    }
  }
  return {
    binding: {
      documentId: 'doc-1',
      baseRevision: '1',
      layerId: 'layer-1',
      sourceAssetId: 'asset-1',
      sourceRevision: 'rev-1',
    },
    baseWarpRevision: 0,
    sourceSize: SOURCE,
    grid: { columns, rows, controlPoints },
    capabilityVersion: 1,
    ...overrides,
  }
}

function transport(result: Awaited<ReturnType<SegmentationTransport['segment']>>): SegmentationTransport {
  return { segment: vi.fn(async () => result) }
}

describe('extractContourFeatures', () => {
  /** 构造一个"床头窄、床身宽"的合成掩码（亮度编码，全不透明）。 */
  function makeBedMask(width: number, height: number) {
    const data = new Uint8ClampedArray(width * height * 4)
    const narrowTop = height * 0.25
    const narrowBottom = height * 0.5
    for (let y = 0; y < height; y += 1) {
      // 床头段窄、床身段宽；其余为空。
      const inNarrow = y >= narrowTop && y < narrowBottom
      const inWide = y >= narrowBottom && y < height * 0.9
      if (!inNarrow && !inWide) continue
      const halfWidth = inNarrow ? width * 0.2 : width * 0.4
      const centre = width / 2
      for (let x = Math.round(centre - halfWidth); x < Math.round(centre + halfWidth); x += 1) {
        const base = (y * width + x) * 4
        data[base] = 255
        data[base + 1] = 255
        data[base + 2] = 255
        data[base + 3] = 255
      }
    }
    return { data, width, height }
  }

  it('finds features only where the subject exists', () => {
    const features = extractContourFeatures(makeBedMask(200, 200))
    expect(features.length).toBeGreaterThan(0)
    // 顶部与底部留白不应产生特征点。
    for (const feature of features) {
      expect(feature.y).toBeGreaterThan(0.2)
      expect(feature.y).toBeLessThan(0.95)
    }
  })

  it('detects the width step between the narrow head and the wide body', () => {
    const features = extractContourFeatures(makeBedMask(200, 200))
    const widths = features.map((feature) => feature.width)
    // 窄段宽约 0.4、宽段约 0.8：两者都应出现，说明转折被抓住。
    expect(Math.min(...widths)).toBeLessThan(0.5)
    expect(Math.max(...widths)).toBeGreaterThan(0.7)
  })

  it('returns features sorted by y so grid rows stay ordered', () => {
    const features = extractContourFeatures(makeBedMask(200, 200))
    for (let index = 1; index < features.length; index += 1) {
      expect(features[index]!.y).toBeGreaterThanOrEqual(features[index - 1]!.y)
    }
  })

  it('returns nothing for an empty mask', () => {
    const empty = { data: new Uint8ClampedArray(100 * 100 * 4), width: 100, height: 100 }
    expect(extractContourFeatures(empty)).toEqual([])
  })
})

describe('fitGridToContour', () => {
  const controlPoints = request().grid.controlPoints

  /** 床头窄、床身宽的 T 形轮廓（与实测床图一致）。 */
  const bedContour = [
    { y: 0.25, left: 0.34, right: 0.64 },
    { y: 0.40, left: 0.27, right: 0.70 },
    { y: 0.55, left: 0.27, right: 0.70 },
    { y: 0.70, left: 0.13, right: 0.86 },
    { y: 0.78, left: 0.13, right: 0.86 },
  ]

  it('makes the top row match the narrow headboard and the bottom row the wide body', () => {
    // 这是"网格贴合 mask 轮廓"的核心：不同行的宽度必须不同。
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: bedContour,
    })
    const topWidth = out[2]!.position.x - out[0]!.position.x
    const bottomWidth = out[8]!.position.x - out[6]!.position.x
    expect(bottomWidth).toBeGreaterThan(topWidth)
  })

  it('places the outer columns on the contour edges', () => {
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: bedContour,
    })
    // 第一行贴 y=0.25 的左右边界。
    expect(out[0]!.position.x / SOURCE.width).toBeCloseTo(0.34, 2)
    expect(out[2]!.position.x / SOURCE.width).toBeCloseTo(0.64, 2)
    // 最后一行贴 y=0.78 的左右边界。
    expect(out[6]!.position.x / SOURCE.width).toBeCloseTo(0.13, 2)
    expect(out[8]!.position.x / SOURCE.width).toBeCloseTo(0.86, 2)
  })

  it('keeps the grid monotonic so cells cannot cross', () => {
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: bedContour,
    })
    expect(isValidWarpGrid(out, 3, 3)).toBe(true)
  })

  it('never collapses a row even when the contour narrows to a tip', () => {
    // 实测床脚最后一行宽度骤降到 0.031；不加下限会让该行塌成一条线。
    const withTip = [
      ...bedContour,
      { y: 0.85, left: 0.40, right: 0.41 },
    ]
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: withTip,
    })
    const lastRowWidth = out[8]!.position.x - out[6]!.position.x
    expect(lastRowWidth).toBeGreaterThan(SOURCE.width * 0.1)
  })

  it('keeps the image scale unchanged', () => {
    // 只移动控制点、不改 bounds ⇒ 图像不会被压缩。
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: bedContour,
    })
    expect(out).toHaveLength(controlPoints.length)
  })

  it('rejects a cell whose edges cross even though rows and columns are monotonic', () => {
    // Codex review 的反例：(0,0) (1,10) (100,100) (101,11)
    // 每行 x 递增、每列 y 递增，但左右边斜率 1.0 vs 0.01，四边形严重自交。
    const crossed = [
      { position: { x: 0, y: 0 } },
      { position: { x: 1, y: 10 } },
      { position: { x: 100, y: 100 } },
      { position: { x: 101, y: 11 } },
    ]
    expect(isValidWarpGrid(crossed, 2, 2)).toBe(false)
  })

  it('accepts a well-formed grid', () => {
    expect(isValidWarpGrid(controlPoints, 3, 3)).toBe(true)
  })

  it('falls back to the exact original grid when the contour crosses cells', () => {
    // 轮廓左右边界**反向**（left > right）⇒ 行内控制点会倒序 ⇒ 必须原样返回。
    // 注意：仅仅"行与行之间左右跳动"是合法形状（如沙漏），不会触发回退。
    const crossed = [
      { y: 0.2, left: 0.9, right: 0.1 },
      { y: 0.5, left: 0.9, right: 0.1 },
      { y: 0.8, left: 0.9, right: 0.1 },
    ]
    const out = fitGridToContour({
      controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: crossed,
    })
    // 断言**等于原网格**，而不仅是"单调"。
    expect(out).toEqual(controlPoints.map((point) => ({ id: point.id, position: point.position })))
  })

  it('does nothing without a contour', () => {
    const out = fitGridToContour({ controlPoints, columns: 3, rows: 3, sourceSize: SOURCE, contour: [] })
    expect(out).toEqual(controlPoints.map((point) => ({ id: point.id, position: point.position })))
  })
})

describe('recommendGridDensity', () => {
  function featuresFor(width: number, height: number, complexity = 0.1) {
    const list = []
    const rows = 8
    for (let row = 0; row <= rows; row += 1) {
      list.push({
        x: 0.5,
        y: 0.1 + (row / rows) * height,
        width,
        curvature: complexity,
      })
    }
    return list
  }

  it('suggests a wider grid for a wide subject', () => {
    // 床这类横向主体：列数应多于行数。
    const out = recommendGridDensity({
      features: featuresFor(0.74, 0.54), sourceSize: { width: 1620, height: 1080 },
    })
    expect(out.columns).toBeGreaterThanOrEqual(out.rows)
  })

  it('suggests a taller grid for a tall subject', () => {
    const out = recommendGridDensity({
      features: featuresFor(0.3, 0.85), sourceSize: { width: 1080, height: 1620 },
    })
    expect(out.rows).toBeGreaterThanOrEqual(out.columns)
  })

  it('stays within the supported 2..8 range', () => {
    const out = recommendGridDensity({
      features: featuresFor(1, 1, 10), sourceSize: { width: 400, height: 400 },
    })
    expect(out.columns).toBeGreaterThanOrEqual(2)
    expect(out.columns).toBeLessThanOrEqual(8)
    expect(out.rows).toBeGreaterThanOrEqual(2)
    expect(out.rows).toBeLessThanOrEqual(8)
  })

  it('falls back to the current grid when there are no features', () => {
    const out = recommendGridDensity({
      features: [], sourceSize: { width: 400, height: 300 }, current: { columns: 4, rows: 2 },
    })
    expect(out).toEqual({ columns: 4, rows: 2 })
  })
})

describe('isDensityChangeMeaningful', () => {
  it('ignores a difference of one segment', () => {
    // 只差一格不值得打断用户。
    expect(isDensityChangeMeaningful({ columns: 3, rows: 3 }, { columns: 4, rows: 3 })).toBe(false)
  })

  it('reports a real change', () => {
    expect(isDensityChangeMeaningful({ columns: 3, rows: 3 }, { columns: 5, rows: 3 })).toBe(true)
  })
})

describe('createPerceptionWarpCandidateProvider', () => {
  it('fails when segmentation returns masks but no contour', async () => {
    // bbox-only 路径与掩码读取失败都会返回非空 masks + 空 contour。
    // 若此时产出"无变化候选"，界面会把空结果当成成功（Codex review 发现 1）。
    const provider = createPerceptionWarpCandidateProvider({
      transport: transport({
        masks: [{ box: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 }, score: 0.9 }],
        sourceSize: SOURCE,
      }),
    })
    await expect(provider.propose(request())).rejects.toThrow(/no usable contour/i)
  })

  it('fails when segmentation returns no masks at all', async () => {
    const provider = createPerceptionWarpCandidateProvider({
      transport: transport({ masks: [], sourceSize: SOURCE }),
    })
    await expect(provider.propose(request())).rejects.toThrow(/no masks/i)
  })

  it('fails when the transport is unreachable', async () => {
    const provider = createPerceptionWarpCandidateProvider({
      transport: { segment: async () => undefined },
    })
    await expect(provider.propose(request())).rejects.toThrow(/no masks/i)
  })

  it('produces a bound candidate carrying provenance and density advice', async () => {
    const provider = createPerceptionWarpCandidateProvider({
      transport: transport({
        masks: [{ box: { x: 0.2, y: 0.2, width: 0.6, height: 0.5 }, score: 0.9 }],
        sourceSize: SOURCE,
        features: [
          { x: 0.4, y: 0.3, width: 0.3, curvature: 0.2 },
          { x: 0.5, y: 0.6, width: 0.7, curvature: 0.3 },
        ],
        contour: [
          { y: 0.2, left: 0.3, right: 0.7 },
          { y: 0.5, left: 0.2, right: 0.8 },
          { y: 0.8, left: 0.1, right: 0.9 },
        ],
      }),
      prompt: 'bed',
    })
    const candidate = await provider.propose(request())
    expect(candidate.kind).toBe('candidateWarp')
    expect(candidate.binding).toEqual(request().binding)
    expect(candidate.controlPoints).toHaveLength(9)
    expect(candidate.pluginNamespace?.['editor.warp.gridDensity']).toBeDefined()
  })

  it('passes the asset identity, source size and prompt to the transport', async () => {
    const segment = vi.fn(async () => ({
      masks: [{ box: { x: 0.2, y: 0.2, width: 0.6, height: 0.5 }, score: 1 }],
      sourceSize: SOURCE,
      contour: [
        { y: 0.2, left: 0.3, right: 0.7 },
        { y: 0.8, left: 0.1, right: 0.9 },
      ],
    }))
    const provider = createPerceptionWarpCandidateProvider({ transport: { segment }, prompt: 'stair' })
    await provider.propose(request())
    expect(segment).toHaveBeenCalledWith({
      assetId: 'asset-1', revision: 'rev-1', sourceSize: SOURCE, prompt: 'stair',
    })
  })
})
