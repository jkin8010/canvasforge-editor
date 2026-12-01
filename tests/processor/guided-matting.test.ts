import { describe, expect, it } from 'vitest'
import { normalizeGuidedMattingRoi, validateGuidedMattingInput, type ProcessorSource } from '../../src/processor/index.js'

const source: ProcessorSource = {
  blob: new Blob(['pixels'], { type: 'image/png' }),
  width: 100,
  height: 80,
  mimeType: 'image/png',
}

describe('guided matting contract', () => {
  it('normalizes an ROI to source bounds and positive direction', () => {
    expect(normalizeGuidedMattingRoi({ x: 90, y: 70, width: -30, height: -40 }, 100, 80)).toEqual({
      x: 60,
      y: 30,
      width: 30,
      height: 40,
    })
  })

  it('rejects invalid prompts and mismatched mask dimensions', () => {
    const errors = validateGuidedMattingInput({
      source,
      mask: { ...source, width: 50 },
      roi: { x: 0, y: 0, width: 100, height: 80 },
      prompts: [
        { kind: 'foreground', geometry: { kind: 'stroke', points: [] } },
        { kind: 'background', geometry: { kind: 'point', x: 120, y: 10 } },
      ],
      unknownBandRadius: -1,
    })

    expect(errors).toEqual(expect.arrayContaining([
      'Guided matting mask dimensions must match the source.',
      'Unknown band radius must be a non-negative finite number.',
      'Prompt 0 stroke must contain at least one point.',
      'Prompt 1 point is outside the source.',
    ]))
  })
})
