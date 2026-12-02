import type { ActionDescriptor } from './types.js'
import { matchesActionShortcut, type ShortcutEvent, type ShortcutPlatform } from './shortcut.js'

export type { ShortcutEvent } from './shortcut.js'

/**
 * 按注册顺序找出第一条「键位命中且当前可用」的动作。
 *
 * 注册顺序即优先级：内置动作先注册，Host 追加的动作排在后面，
 * 所以同一个组合键冲突时是「现有行为不被新动作悄悄改掉」而不是相反。
 *
 * 为什么把门禁交给这里而不是命中之后：禁用的动作如果先命中就 return，
 * 它会永久遮住后面那条同键位、且确实可用的动作——按键变成什么都不做，
 * 正是这次重构要消灭的分叉。传 `isEnabled` 后由分发器给出「这一条现在能不能跑」，
 * 查找会跳过不能跑的候选，命中即保证可运行。
 *
 * `isEnabled` 缺省视为全部可用（只问「这个键属于谁」）；菜单栏的渲染与测试走这条路。
 */
export function findShortcutAction(
  actions: readonly ActionDescriptor[],
  event: ShortcutEvent,
  platform: ShortcutPlatform,
  isEnabled?: (action: ActionDescriptor) => boolean,
): ActionDescriptor | undefined {
  return actions.find(
    (action) => matchesActionShortcut(action, event, platform) && (isEnabled?.(action) ?? true),
  )
}
