/**
 * CUT-07-MASKFILTER-01：Mask Blur/Sharpen 参数契约（TS 与 Rust 同口径）。
 *
 * - radiusPx：非有限/负值 → 0；四舍五入；clamp [0, 64]；
 * - amount：非有限/负值 → 0；clamp [0, 3]。
 * 范围边界与 Rust `mask_filter_radius` / `mask_filter_amount` 完全一致。
 */
export const MASK_FILTER_MAX_RADIUS_PX = 64
export const MASK_FILTER_MAX_AMOUNT = 3

export function normalizeMaskFilterRadius(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value) > MASK_FILTER_MAX_RADIUS_PX
    ? MASK_FILTER_MAX_RADIUS_PX
    : Math.round(value)
}

export function normalizeMaskFilterAmount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return value > MASK_FILTER_MAX_AMOUNT ? MASK_FILTER_MAX_AMOUNT : value
}
