import { describe, expect, it } from 'vitest'

import { edgeRefineUnknownBand, isMagicBrushRequestCurrent, magicBrushPrompts, magicBrushRoi, type MagicBrushStroke } from '../../src/react/plugins/builtin/magic-brush.js'

const strokes: MagicBrushStroke[] = [
  { kind: 'foreground', radius: 10, points: [{ x: 50, y: 60 }, { x: 70, y: 60 }] },
  { kind: 'background', radius: 5, points: [{ x: 120, y: 90 }] },
]

describe('magic brush MVP helpers', () => {
  it('builds a clamped ROI from every stroke bbox plus radius and padding', () => {
    expect(magicBrushRoi(strokes, 200, 150, 24)).toEqual({ x: 16, y: 26, width: 133, height: 93 })
    expect(magicBrushRoi(strokes, 100, 100, 24)).toEqual({ x: 16, y: 26, width: 84, height: 74 })
    expect(magicBrushRoi([], 100, 100)).toBeUndefined()
  })

  it('maps fg/bg strokes to guided matting stroke prompts without changing kinds', () => {
    expect(magicBrushPrompts(strokes)).toEqual([
      { kind: 'foreground', geometry: { kind: 'stroke', points: [{ x: 50, y: 60 }, { x: 70, y: 60 }] } },
      { kind: 'background', geometry: { kind: 'stroke', points: [{ x: 120, y: 90 }] } },
    ])
  })

  it('rejects stale document/layer/session results but accepts current ones', () => {
    const request = { documentId: 'doc', layerId: 'layer', sessionRevision: 3, token: 7 }
    expect(isMagicBrushRequestCurrent(request, { documentId: 'doc', layerId: 'layer', sessionRevision: 3 })).toBe(true)
    expect(isMagicBrushRequestCurrent(request, { documentId: 'doc', layerId: 'other', sessionRevision: 3 })).toBe(false)
    expect(isMagicBrushRequestCurrent(request, { documentId: 'doc', layerId: 'layer', sessionRevision: 4 })).toBe(false)
    expect(isMagicBrushRequestCurrent(request, { documentId: 'other', layerId: 'layer', sessionRevision: 3 })).toBe(false)
  })

  it('maps edge band to a clamped guided-matting unknown band', () => {
    expect(edgeRefineUnknownBand(6)).toBe(6)
    expect(edgeRefineUnknownBand(0)).toBe(1)
    expect(edgeRefineUnknownBand(99)).toBe(16)
    expect(edgeRefineUnknownBand(Number.NaN)).toBe(4)
  })
})
