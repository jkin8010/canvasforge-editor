/** Blend modes supported by the canonical document model.
 *
 * Values intentionally use the Canvas/Fabric compositing names so an engine
 * can project them without UI-specific translation.
 */
export const BLEND_MODES = [
  // `normal` is retained as a legacy document alias and is normalized by engines.
  'normal',
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const

export type BlendMode = (typeof BLEND_MODES)[number]

export function isBlendMode(value: string): value is BlendMode {
  return (BLEND_MODES as readonly string[]).includes(value)
}

export function validateBlendMode(value: string): string[] {
  return isBlendMode(value) ? [] : [`Unsupported blend mode: ${value}`]
}

export function toCanvasBlendMode(value: BlendMode): Exclude<BlendMode, 'normal'> {
  return value === 'normal' ? 'source-over' : value
}
