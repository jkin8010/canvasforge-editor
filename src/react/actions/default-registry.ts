import type { ActionRegistry } from './registry.js'
import { builtinActionRegistry } from './builtin.js'

/**
 * 内置动作的缺省注册表——就是 `builtinActionRegistry` 本身，不另建实例。
 *
 * 早先这里自己 create 了一份：结果是进程里同时存在两份「内置动作」，
 * Host 按旧文档往 `builtinActionRegistry` 追加的动作，两个分发器（菜单栏、EditorProvider）
 * 都看不见——正是「菜单里有、快捷键按不动」那条分叉换了个位置长回来。
 *
 * 注意这是**可变**注册表（register / unregister 会生效）。Host 想追加动作应当注入
 * 自己的注册表（`<EditorWorkspace actionRegistry>` → `<EditorProvider actionRegistry>`），
 * 不要改这份共享实例：改动会泄漏到同进程的每个工作台（包括 Mask 弹窗里嵌套的那个），
 * 并在 StrictMode / HMR 重跑 effect 时撞上重复 ID 抛错。
 */
export function getDefaultActionRegistry(): ActionRegistry {
  return builtinActionRegistry
}
