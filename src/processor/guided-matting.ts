import type { GuidedMattingInput, GuidedMattingPrompt, GuidedMattingRoi } from './types.js'

export function normalizeGuidedMattingRoi(roi: GuidedMattingRoi, width: number, height: number): GuidedMattingRoi {
  const x = clampFinite(roi.x, 0, width)
  const y = clampFinite(roi.y, 0, height)
  const right = clampFinite(roi.x + roi.width, 0, width)
  const bottom = clampFinite(roi.y + roi.height, 0, height)
  return { x: Math.min(x, right), y: Math.min(y, bottom), width: Math.abs(right - x), height: Math.abs(bottom - y) }
}

export function validateGuidedMattingInput(input: GuidedMattingInput): readonly string[] {
  const errors: string[] = []
  if (input.source.width <= 0 || input.source.height <= 0) errors.push('Source dimensions must be positive.')
  const roi = normalizeGuidedMattingRoi(input.roi, input.source.width, input.source.height)
  if (roi.width <= 0 || roi.height <= 0) errors.push('Guided matting ROI must have positive area.')
  if (input.mask && (input.mask.width !== input.source.width || input.mask.height !== input.source.height)) {
    errors.push('Guided matting mask dimensions must match the source.')
  }
  if (input.unknownBandRadius !== undefined && (!Number.isFinite(input.unknownBandRadius) || input.unknownBandRadius < 0)) {
    errors.push('Unknown band radius must be a non-negative finite number.')
  }
  input.prompts.forEach((prompt, index) => {
    errors.push(...validatePrompt(prompt, index, input.source.width, input.source.height))
  })
  return errors
}

function validatePrompt(prompt: GuidedMattingPrompt, index: number, width: number, height: number): string[] {
  const errors: string[] = []
  const geometry = prompt.geometry
  if (geometry.kind === 'point') {
    if (!inside(geometry.x, geometry.y, width, height)) errors.push(`Prompt ${index} point is outside the source.`)
  } else if (geometry.kind === 'stroke') {
    if (geometry.points.length === 0) errors.push(`Prompt ${index} stroke must contain at least one point.`)
    geometry.points.forEach((point) => {
      if (!inside(point.x, point.y, width, height)) errors.push(`Prompt ${index} stroke contains a point outside the source.`)
    })
  } else if (geometry.width <= 0 || geometry.height <= 0) {
    errors.push(`Prompt ${index} rectangle must have positive area.`)
  }
  return errors
}

function inside(x: number, y: number, width: number, height: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= width && y <= height
}

function clampFinite(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min
}
