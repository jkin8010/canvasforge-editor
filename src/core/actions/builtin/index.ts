/**
 * 内置动作注册入口。
 *
 * 用函数而不是模块副作用：注册顺序与时机要能由调用方控制，测试里也才能干净地重置。
 */
import { registerAlignToCanvas, registerAlignToSelectionBounds } from './align-to-canvas.js'
import { registerAlignToReference } from './align-to-reference.js'
import { registerScaleType } from './scale-type.js'
import { registerSetSpacing } from './set-spacing.js'
import { registerSetTextAlign } from './set-text-align.js'
import { registerSetWeight } from './set-weight.js'

export function registerBuiltinDesignActions(): void {
  registerAlignToCanvas()
  registerAlignToSelectionBounds()
  registerAlignToReference()
  registerScaleType()
  registerSetSpacing()
  registerSetTextAlign()
  registerSetWeight()
}

let ensured = false

/**
 * 幂等注册：UI 与 MCP 都可能先调用，重复注册会被注册表拒绝。
 *
 * 用函数内 flag 而不是模块副作用，是因为注册表本身支持重置（测试要）。
 * 重置后再次调用 ensure 不应被 flag 挡住——所以 resetDesignActionsForTests 时会一并清 flag。
 */
export function ensureBuiltinDesignActions(): void {
  if (ensured) return
  registerBuiltinDesignActions()
  ensured = true
}

/** 仅供测试：让 ensure 能在注册表重置后重新生效。 */
export function resetBuiltinDesignActionFlagForTests(): void {
  ensured = false
}
