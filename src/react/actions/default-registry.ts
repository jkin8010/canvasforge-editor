import type { ActionRegistry } from './registry.js'
import { createActionRegistry } from './registry.js'
import { createBuiltinActions } from './builtin.js'

let defaultRegistry: ActionRegistry | undefined

/**
 * 内置动作的唯一注册表实例（进程内单例）。
 *
 * 菜单栏与 EditorProvider 的快捷键分发必须看到同一份动作：两边各建一个注册表看似无害，
 * 但 Host 往其中一个追加动作后，另一个就会「菜单里有、快捷键按不动」。
 * 用单例而不是模块顶层常量，是为了让「没渲染菜单栏」的场景（例如只跑画布）
 * 不必为建表付出代价；注册表本身是不可变的动作集合，复用没有状态泄漏。
 */
export function getDefaultActionRegistry(): ActionRegistry {
  defaultRegistry ??= createActionRegistry(createBuiltinActions())
  return defaultRegistry
}
