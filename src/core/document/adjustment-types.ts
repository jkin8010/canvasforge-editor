export const ADJUSTMENT_KINDS = [
  'exposure',
  'hue-saturation',
  'invert',
  'black-and-white',
  'color-balance',
] as const

export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number]

export interface AdjustmentDefinition {
  id?: string
  kind: AdjustmentKind
  amount: number
  enabled?: boolean
}

export function validateAdjustmentDefinition(adjustment: AdjustmentDefinition): string[] {
  const errors: string[] = []
  if (adjustment.id !== undefined && !adjustment.id) errors.push('Adjustment id is required')
  if (!ADJUSTMENT_KINDS.includes(adjustment.kind)) errors.push(`Unsupported adjustment: ${adjustment.kind}`)
  if (!Number.isFinite(adjustment.amount) || adjustment.amount < -1 || adjustment.amount > 1) {
    errors.push('Adjustment amount must be between -1 and 1')
  }
  return errors
}
