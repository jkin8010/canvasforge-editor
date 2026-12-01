export type PixelSampleType = 'u8' | 'u16' | 'f32'
export type PixelChannels = 'gray' | 'gray-alpha' | 'rgb' | 'rgba'
export type AlphaMode = 'none' | 'straight' | 'premultiplied'
export type MaskMode = 'alpha' | 'luminance'

export interface PixelDescription {
  width: number
  height: number
  sampleType: PixelSampleType
  channels: PixelChannels
  alphaMode: AlphaMode
  colorSpace?: string
  transferFunction?: string
  iccProfile?: Uint8Array
}

export interface MaskCompositionParameters {
  mode: MaskMode
  enabled: boolean
  inverted: boolean
  strength: number
}

export interface MaskDisplayParameters {
  overlayOpacity: number
}

export interface EffectiveMaskResult {
  value: number
  sourceValue: number
}

export function validatePixelDescription(description: PixelDescription): void {
  if (!Number.isInteger(description.width) || description.width <= 0) throw new Error('Pixel width must be a positive integer')
  if (!Number.isInteger(description.height) || description.height <= 0) throw new Error('Pixel height must be a positive integer')
}

export function validateMaskComposition(parameters: MaskCompositionParameters): void {
  if (!Number.isFinite(parameters.strength) || parameters.strength < 0 || parameters.strength > 1) {
    throw new Error('Mask strength must be between 0 and 1')
  }
}

export function validateMaskDisplay(parameters: MaskDisplayParameters): void {
  if (!Number.isFinite(parameters.overlayOpacity) || parameters.overlayOpacity < 0 || parameters.overlayOpacity > 1) {
    throw new Error('Mask overlay opacity must be between 0 and 1')
  }
}

export function calculateEffectiveMask(
  maskValue: number,
  parameters: MaskCompositionParameters,
): EffectiveMaskResult {
  validateMaskComposition(parameters)
  const sourceValue = clamp01(maskValue)
  const normalized = parameters.inverted ? 1 - sourceValue : sourceValue
  return {
    sourceValue,
    value: parameters.enabled ? (1 - parameters.strength) + parameters.strength * normalized : 1,
  }
}

export function applyMaskToAlpha(
  sourceAlpha: number,
  maskValue: number,
  parameters: MaskCompositionParameters,
): number {
  return clamp01(sourceAlpha) * calculateEffectiveMask(maskValue, parameters).value
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Pixel value must be finite')
  return Math.min(1, Math.max(0, value))
}
