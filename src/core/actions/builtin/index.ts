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

import { onDesignActionsReset } from '../types.js'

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
let subscribed = false

// 稳定的函数引用：onDesignActionsReset 按引用去重，每次新建闭包会让订阅数组无限增长。
function resetEnsured(): void {
  ensured = false
}

/**
 * 幂等注册：UI 与 MCP 都可能先调用，重复注册会被注册表拒绝。
 *
 * 用函数内 flag 而不是模块副作用，是因为注册顺序与时机要由调用方控制；
 * flag 与注册表的生命周期由 onDesignActionsReset 绑定，不需要测试另调复位函数。
 * 订阅放在第一次 ensure 时做（不是模块顶层副作用）：package.json 声明了 sideEffects，
 * 打包器有权把「没有任何导出依赖」的顶层调用摇掉。
 * 注意：先手工 registerDesignAction 再调 ensure 不是受支持的用法（仍会撞重复）。
 */
export function ensureBuiltinDesignActions(): void {
  if (!subscribed) {
    onDesignActionsReset(resetEnsured)
    subscribed = true
  }
  if (ensured) return
  registerBuiltinDesignActions()
  ensured = true
}
