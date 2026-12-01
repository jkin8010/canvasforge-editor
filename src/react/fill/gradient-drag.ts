/**
 * FILL-GRADIENT-02：画布拖拽渐变的 armed 状态（Context Options 与 Canvas Viewport 共享）。
 *
 * 独立外部 store：不写文档/History；armed 只描述"下一次画布拖拽要创建哪种渐变"。
 * Context bar 负责提供 stops/placement，canvas 负责指针手势，release 后通过
 * `canvasforge:gradient-drag` CustomEvent 把文档坐标端点交回 context bar 执行一次填充。
 */
import type { FillPlacement } from './fill-document.js'
import type { GradientKind, GradientStopInput } from './gradient-fill.js'

export interface GradientDragArm {
  readonly kind: GradientKind
  readonly stops: readonly GradientStopInput[]
  readonly placement: FillPlacement
  /** 图层名称/无障碍用的代表色（start stop）。 */
  readonly color: string
}

export interface GradientDragShape {
  readonly start: { readonly x: number; readonly y: number }
  readonly end: { readonly x: number; readonly y: number }
}

export interface GradientDragRequest extends GradientDragArm, GradientDragShape {}

let armed: GradientDragArm | null = null
let applying = false
let lastKey = ''
let lastAt = 0

/** 一次拖拽只能落一次填充；多个 ContextOptionsBar 实例共享此锁。 */
export function tryBeginGradientDragApply(key: string): boolean {
  const now = Date.now()
  if (applying) return false
  if (key === lastKey && now - lastAt < 600) return false
  applying = true
  lastKey = key
  lastAt = now
  return true
}

export function endGradientDragApply(): void {
  applying = false
}
const listeners = new Set<() => void>()

export function getGradientDragArm(): GradientDragArm | null {
  return armed
}

export function setGradientDragArm(next: GradientDragArm | null): void {
  armed = next
  for (const listener of listeners) listener()
}

export function subscribeGradientDrag(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function dispatchGradientDragRequest(request: GradientDragRequest): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<GradientDragRequest>('canvasforge:gradient-drag', { detail: request }))
}
