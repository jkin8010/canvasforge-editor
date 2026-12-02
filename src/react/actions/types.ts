import type { EditorContextValue } from '../editor/editor-context.js'

/**
 * Action 的菜单归属。
 *
 * 同一个 Action 只能挂在一个组里：分组决定它出现在哪个 Application Menu，
 * 也决定了「同一个操作不会同时出现在两处」这条信息架构约束
 * （见 docs/02-information-architecture/menu.md）。
 */
export type ActionGroup = 'edit' | 'select' | 'image' | 'layer' | 'view'

/** 快捷键描述：只描述键位，具体修饰键文本由渲染层按平台格式化。 */
export interface ActionShortcut {
  readonly key: string
  /** Cmd（macOS）/ Ctrl（其他平台）。 */
  readonly mod?: boolean
  readonly shift?: boolean
  readonly alt?: boolean
}

/**
 * 一个可执行动作的完整描述。
 *
 * Menu、未来的 Command Palette 与快捷键分发都读同一份描述：
 * 谁触发不重要，动作语义只有一处定义。
 */
export interface ActionDescriptor {
  /** 稳定 ID（`<group>.<verb>`），菜单、测试与 Host 都按它引用。 */
  readonly id: string
  /** 文案的 i18n key；不允许直接塞自然语言，否则多语言必然漏。 */
  readonly labelKey: string
  readonly group: ActionGroup
  readonly shortcut?: ActionShortcut
  /**
   * 备用键位：只参与分发，不参与渲染。
   *
   * 同一个动作在不同平台/肌肉记忆下可能有两个按法（重做在 macOS 是 ⇧⌘Z、在 Windows 是 Ctrl+Y）。
   * 菜单右侧只能显示一个提示，但分发器必须认出全部；写成两个动作会让菜单出现两行同样的项，
   * 也违反「一个操作只出现在一处」的信息架构约束。
   */
  readonly aliases?: readonly ActionShortcut[]
  /**
   * 不可用时的理由 key。
   *
   * 灰掉的项必须能解释为什么点不动（docs/04-editor-architecture/gap-handling-policy.md：
   * 显式拒绝 + 可判定理由，不许静默）。没有理由 key 的禁用项在渲染层仍会禁用，
   * 但不会给 title —— 这种写法应当被视为缺陷。
   */
  readonly disabledReasonKey?: string
  /**
   * 按状态给出不同理由 key（优先于 `disabledReasonKey`）。
   *
   * 同一个动作在不同草稿状态下禁用原因不同（例如「应用裁切」在 Trim 编辑中是"用错入口"，
   * 在没草稿时是"没草稿"）：只留一个静态 key 会说错话。
   */
  disabledReason?(context: EditorContextValue): string | undefined
  isEnabled?(context: EditorContextValue): boolean
  /** 复选/单选类动作的当前状态。 */
  isChecked?(context: EditorContextValue): boolean
  run(context: EditorContextValue): void | Promise<void>
}
