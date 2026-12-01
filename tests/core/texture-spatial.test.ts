/**
 * E7.3：深度/法线/置信度辅助投影。
 *
 * 验收口径要求"明确相对/度量深度、单位、相机及遮挡"。这些语义如果含糊，
 * 会造成**静默的错误几何**——比直接报错更难发现。
 */

import { describe, expect, it } from 'vitest'

import {
  applyDepthDistortion,
  depthScaleAt,
  hasSpatialEffect,
  isConfidenceSufficient,
  validateSpatialData,
  type TextureSpatialData,
} from '../../src/core/index.js'

function spatial(overrides: Partial<TextureSpatialData> = {}): TextureSpatialData {
  return {
    depthAssetId: 'depth-1',
    depthRevision: 'd1',
    kind: 'relative',
    depthStrength: 1,
    ...overrides,
  }
}

describe('validateSpatialData', () => {
  it('accepts a well-formed relative depth', () => {
    expect(validateSpatialData(spatial()).ok).toBe(true)
  })

  it('accepts a metric depth with a unit', () => {
    expect(validateSpatialData(spatial({ kind: 'metric', unit: 'm' })).ok).toBe(true)
  })

  it('rejects metric depth without a unit', () => {
    // 默认成米会静默产出错误的透视强度。
    const result = validateSpatialData(spatial({ kind: 'metric' }))
    expect(result).toMatchObject({ ok: false, code: 'metric-depth-needs-unit' })
  })

  it('rejects relative depth that carries a unit', () => {
    const result = validateSpatialData(spatial({ kind: 'relative', unit: 'm' }))
    expect(result).toMatchObject({ ok: false, code: 'relative-depth-has-unit' })
  })

  it('rejects a declared kind with no depth asset', () => {
    const result = validateSpatialData(spatial({ depthAssetId: undefined }))
    expect(result).toMatchObject({ ok: false, code: 'missing-depth-asset' })
  })

  it('rejects depth strength outside 0..1', () => {
    expect(validateSpatialData(spatial({ depthStrength: 1.5 })).ok).toBe(false)
    expect(validateSpatialData(spatial({ depthStrength: -0.1 })).ok).toBe(false)
  })

  it('rejects an out-of-range confidence floor', () => {
    expect(validateSpatialData(spatial({ minConfidence: 2 })).ok).toBe(false)
  })

  it('rejects a non-positive focal length', () => {
    expect(validateSpatialData(spatial({ focalLength: 0 })).ok).toBe(false)
  })

  it('treats missing data as valid (plain plane texture)', () => {
    expect(validateSpatialData(undefined).ok).toBe(true)
  })
})

describe('hasSpatialEffect', () => {
  it('is false without depth', () => {
    expect(hasSpatialEffect(undefined)).toBe(false)
    expect(hasSpatialEffect(spatial({ depthAssetId: undefined }))).toBe(false)
  })

  it('is false when strength is zero', () => {
    // 强度 0 应当完全等价于平面贴图，不能悄悄留下微小扰动。
    expect(hasSpatialEffect(spatial({ depthStrength: 0 }))).toBe(false)
  })

  it('is true when depth and strength are both present', () => {
    expect(hasSpatialEffect(spatial({ depthStrength: 0.5 }))).toBe(true)
  })
})

describe('depthScaleAt', () => {
  it('is neutral at mid depth', () => {
    expect(depthScaleAt(0.5, 1)).toBeCloseTo(1, 9)
  })

  it('enlarges near pixels and shrinks far pixels', () => {
    expect(depthScaleAt(1, 1)).toBeGreaterThan(1)
    expect(depthScaleAt(0, 1)).toBeLessThan(1)
  })

  it('collapses to neutral when strength is zero', () => {
    expect(depthScaleAt(1, 0)).toBeCloseTo(1, 9)
    expect(depthScaleAt(0, 0)).toBeCloseTo(1, 9)
  })

  it('clamps out-of-range inputs instead of producing extreme scales', () => {
    expect(depthScaleAt(5, 1)).toBe(depthScaleAt(1, 1))
    expect(depthScaleAt(-5, 1)).toBe(depthScaleAt(0, 1))
  })
})

describe('isConfidenceSufficient', () => {
  it('accepts everything when no floor is set', () => {
    expect(isConfidenceSufficient(0, undefined)).toBe(true)
  })

  it('rejects low-confidence pixels so they fall back to planar', () => {
    // 低置信度被放大成几何后，用户既无法解释也无法修正。
    expect(isConfidenceSufficient(0.2, 0.5)).toBe(false)
    expect(isConfidenceSufficient(0.8, 0.5)).toBe(true)
  })

  it('treats non-finite confidence as insufficient', () => {
    expect(isConfidenceSufficient(Number.NaN, 0.5)).toBe(false)
  })
})

describe('applyDepthDistortion', () => {
  it('leaves the centre fixed regardless of depth', () => {
    const centre = applyDepthDistortion({ x: 0.5, y: 0.5 }, 1, 1)
    expect(centre.x).toBeCloseTo(0.5, 9)
    expect(centre.y).toBeCloseTo(0.5, 9)
  })

  it('pushes edge coordinates outward for near pixels', () => {
    const near = applyDepthDistortion({ x: 1, y: 0.5 }, 1, 1)
    expect(near.x).toBeGreaterThan(1)
  })

  it('is a no-op at zero strength', () => {
    const uv = { x: 0.8, y: 0.3 }
    const out = applyDepthDistortion(uv, 1, 0)
    expect(out.x).toBeCloseTo(uv.x, 9)
    expect(out.y).toBeCloseTo(uv.y, 9)
  })
})
