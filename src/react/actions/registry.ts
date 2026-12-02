import type { EditorContextValue } from '../editor/editor-context.js'
import type { ActionDescriptor, ActionGroup } from './types.js'

export type ActionRegistryListener = (registry: ActionRegistry) => void

/**
 * Action Registry：动作的唯一注册表。
 *
 * 设计取舍：
 * - **重复 ID 直接抛错**。静默覆盖会让「菜单点了另一个动作」这种 bug 无法定位；
 *   注册发生在启动期，抛错是能立刻看到代价最小的方案。
 * - **批量注册是原子的**。先整批校验再写入，避免"注册到一半失败、注册表停在半成品"。
 * - **get 未知 ID 抛错**。调用方要么事先 has()，要么就该看到明确失败。
 */
export class ActionRegistry {
  readonly #actions = new Map<string, ActionDescriptor>()
  readonly #listeners = new Set<ActionRegistryListener>()
  #revision = 0
  #snapshot: readonly ActionDescriptor[] | null = null
  readonly #groupSnapshots = new Map<ActionGroup, readonly ActionDescriptor[]>()

  /**
   * 变更计数。`useSyncExternalStore` 的 snapshot 必须是稳定值：每次返回新数组会让 React
   * 认为永远有更新而无限重渲染，所以对外只暴露这个数字，列表另做缓存。
   */
  get revision(): number {
    return this.#revision
  }

  register(action: ActionDescriptor): this {
    return this.registerAll([action])
  }

  registerAll(actions: readonly ActionDescriptor[]): this {
    const incoming = new Set<string>()
    for (const action of actions) {
      if (this.#actions.has(action.id) || incoming.has(action.id)) {
        throw new Error('Action "' + action.id + '" is already registered')
      }
      incoming.add(action.id)
    }
    for (const action of actions) this.#actions.set(action.id, action)
    if (actions.length > 0) {
      this.#invalidate()
      this.#emit()
    }
    return this
  }

  unregister(id: string): boolean {
    const removed = this.#actions.delete(id)
    if (removed) {
      this.#invalidate()
      this.#emit()
    }
    return removed
  }

  has(id: string): boolean {
    return this.#actions.has(id)
  }

  get(id: string): ActionDescriptor {
    const action = this.#actions.get(id)
    if (!action) throw new Error('Unknown action "' + id + '"')
    return action
  }

  /**
   * 注册顺序即菜单内的自然顺序（菜单再按显式列表覆盖）。
   * 返回缓存数组：订阅方（`useSyncExternalStore`）要求「没变更时同一个引用」。
   */
  list(): readonly ActionDescriptor[] {
    this.#snapshot ??= [...this.#actions.values()]
    return this.#snapshot
  }

  /**
   * 按分组列出。结果按 (revision, group) 缓存：调用方常把
   * `() => registry.listByGroup(g)` 直接当 `getSnapshot`，
   * 每次返回新数组会让 React 认为永远有更新而无限重渲染。
   */
  listByGroup(group: ActionGroup): readonly ActionDescriptor[] {
    const cached = this.#groupSnapshots.get(group)
    if (cached !== undefined) return cached
    const list = this.list().filter((action) => action.group === group)
    this.#groupSnapshots.set(group, list)
    return list
  }

  subscribe(listener: ActionRegistryListener): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #invalidate(): void {
    this.#snapshot = null
    this.#groupSnapshots.clear()
    this.#revision += 1
  }

  #emit(): void {
    /*
     * 遍历快照 + 逐个隔离：listener 在回调里 subscribe/unsubscribe 是合法用法，
     * 直接迭代 Set 会漏发或重复发；而某个 listener 抛错不该让 register() 抛出去
     * （写入已经生效，抛错只会让调用方以为没写成，并且其余订阅方收不到通知）。
     */
    for (const listener of [...this.#listeners]) {
      try {
        listener(this)
      } catch (error) {
        console.error('[canvasforge] action registry listener failed', error)
      }
    }
  }
}

export function createActionRegistry(actions: readonly ActionDescriptor[] = []): ActionRegistry {
  return new ActionRegistry().registerAll(actions)
}

/** 缺省视为可用：只有显式声明 isEnabled 的动作才可能禁用。 */
export function isActionEnabled(action: ActionDescriptor, context: EditorContextValue): boolean {
  return action.isEnabled ? action.isEnabled(context) : true
}

export function isActionChecked(action: ActionDescriptor, context: EditorContextValue): boolean {
  return action.isChecked ? action.isChecked(context) : false
}

/**
 * 执行动作并把同步/异步结果统一成 Promise。
 *
 * 返回 Promise 而不是 void：调用方（菜单、命令面板）必须能挂错误处理，
 * 动作内部失败不许变成未处理的 rejection。同步 throw 也要转成 rejected promise ——
 * 否则它会从 click handler 里直接冒出去，绕过调用方的 catch。
 */
export function runAction(action: ActionDescriptor, context: EditorContextValue): Promise<void> {
  /*
   * 门禁在这里再查一次：MenuBar 已经查过，但 runAction 是公开 API，命令面板与
   * 快捷键分发器都会走它。少了这一步，新的调用路径就能绕过 isEnabled 直接执行
   * 被禁用的动作——最危险的是 image.crop.apply，它的门禁存在的意义就是防止
   * Trim 期间或原地矩形上执行破坏性裁切。
   */
  if (!isActionEnabled(action, context)) {
    const reasonKey = action.disabledReason?.(context) ?? action.disabledReasonKey
    return Promise.reject(new Error(reasonKey ?? 'Action "' + action.id + '" is disabled'))
  }
  try {
    return Promise.resolve(action.run(context))
  } catch (error) {
    return Promise.reject(error)
  }
}
