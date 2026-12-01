/**
 * 魔法笔刷 / 边缘精修的配置状态。
 *
 * ## 为什么集中到模块级 store
 *
 * 参数栏（顶部）需要读写这些配置，画布涂抹层（MagicBrushBar）也需要——
 * 两者在组件树上是兄弟而不是父子。继续把状态放在涂抹层内部，参数栏就只能
 * 靠 props 逐层透传，或者各存一份（两份状态必然不同步）。
 *
 * 涂抹过程中的**瞬时状态**（笔画、预览、求解中）不进这里：它们只属于画布层。
 */

export type MagicBrushTool = 'magic' | 'edge'
export type MagicBrushKind = 'foreground' | 'background'
export type EdgePreviewMode = 'overlay' | 'black-white' | 'transparent' | 'onion-skin'
export type BrushAction = 'clear' | 'cancel' | 'confirm'

/** 参数栏要显示的运行状态（由画布层回写）。 */
export interface BrushRuntime {
  readonly solving: boolean
  readonly hasPreview: boolean
  readonly error: string | null
  readonly unavailable: boolean
}

export interface MagicBrushConfig {
  /**
   * 是否启用涂抹。
   *
   * 由**工具选择**驱动：只有魔法笔刷/边缘精修工具激活时才为 true。
   * 否则在移动工具下点击画布也会画上一笔。
   */
  readonly enabled: boolean
  readonly tool: MagicBrushTool
  readonly kind: MagicBrushKind
  readonly radius: number
  readonly edgeBand: number
  readonly softness: number
  readonly previewMode: EdgePreviewMode
  readonly decontaminateEnabled: boolean
  readonly decontaminateColor: string
  readonly decontaminateStrength: number
  readonly runtime: BrushRuntime
}

/**
 * 每个编辑器实例一份状态。
 *
 * 之前这里只有一个模块级单例，而主编辑器与遮罩编辑器是两个 EditorProvider。
 * 于是主界面选中魔法笔刷后，遮罩编辑器里即便显示"移动"，涂抹层也是开着的——
 * 显示与行为读的不是同一份状态。
 */
const listeners = new Map<string, Set<() => void>>()

const DEFAULT_CONFIG: MagicBrushConfig = {
  enabled: false,
  tool: 'magic',
  kind: 'foreground',
  radius: 32,
  edgeBand: 4,
  softness: 50,
  previewMode: 'overlay',
  decontaminateEnabled: false,
  decontaminateColor: '#ffffff',
  decontaminateStrength: 1,
  runtime: { solving: false, hasPreview: false, error: null, unavailable: false },
}

const states = new Map<string, MagicBrushConfig>()

function stateOf(host: string): MagicBrushConfig {
  return states.get(host) ?? DEFAULT_CONFIG
}

/** 待执行的动作：参数栏按钮 → 画布层执行。 */
const pendingActions = new Map<string, BrushAction>()

export function getMagicBrushConfig(host: string): MagicBrushConfig {
  return stateOf(host)
}

export function subscribeMagicBrush(host: string, listener: () => void): () => void {
  const set = listeners.get(host) ?? new Set<() => void>()
  set.add(listener)
  listeners.set(host, set)
  return () => {
    set.delete(listener)
  }
}

function emit(host: string): void {
  for (const listener of listeners.get(host) ?? []) listener()
}

/** 局部更新配置。 */
export function updateMagicBrush(host: string, patch: Partial<Omit<MagicBrushConfig, 'runtime'>>): void {
  states.set(host, { ...stateOf(host), ...patch })
  emit(host)
}

/** 画布层回写运行状态。 */
export function setMagicBrushRuntime(host: string, runtime: BrushRuntime): void {
  const state = stateOf(host)
  const current = state.runtime
  if (
    current.solving === runtime.solving
    && current.hasPreview === runtime.hasPreview
    && current.error === runtime.error
    && current.unavailable === runtime.unavailable
  ) return
  states.set(host, { ...state, runtime })
  emit(host)
}

/** 参数栏请求执行一个动作。 */
export function requestMagicBrushAction(host: string, action: BrushAction): void {
  pendingActions.set(host, action)
  emit(host)
}

/** 画布层取走待执行动作（取到即清空，避免重复执行）。 */
export function consumeMagicBrushAction(host: string): BrushAction | null {
  const action = pendingActions.get(host) ?? null
  pendingActions.delete(host)
  return action
}

/** 测试用：恢复初始状态。 */
export function __resetMagicBrushForTests(host = 'test'): void {
  states.set(host, {
    enabled: false,
    tool: 'magic',
    kind: 'foreground',
    radius: 32,
    edgeBand: 4,
    softness: 50,
    previewMode: 'overlay',
    decontaminateEnabled: false,
    decontaminateColor: '#ffffff',
    decontaminateStrength: 1,
    runtime: { solving: false, hasPreview: false, error: null, unavailable: false },
  })
  pendingActions.delete(host)
  emit(host)
}
