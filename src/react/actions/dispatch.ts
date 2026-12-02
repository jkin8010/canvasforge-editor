import type { ActionDescriptor } from './types.js'
import { matchesActionShortcut, type ShortcutPlatform } from './shortcut.js'

/**
 * 键位匹配用的最小事件形状。
 *
 * 只声明分发真正读的字段：KeyboardEvent 与 React 的合成事件都能直接传进来，
 * 测试也不必伪造整个事件对象。
 */
export interface ShortcutEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly code?: string
}

/**
 * 按注册顺序找出第一条键位命中的动作。
 *
 * 注册顺序即优先级：内置动作先注册，Host 追加的动作排在后面，
 * 所以同一个组合键出现冲突时是「现有行为不被新动作悄悄改掉」而不是相反。
 * 命中的动作可能仍是禁用的——门禁由调用方（isEnabled / runAction）判定，
 * 这里只回答「这个键属于谁」。
 */
export function findShortcutAction(
  actions: readonly ActionDescriptor[],
  event: ShortcutEvent,
  platform: ShortcutPlatform,
): ActionDescriptor | undefined {
  return actions.find((action) => matchesActionShortcut(action, event, platform))
}
