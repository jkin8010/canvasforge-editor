/**
 * 前景色 / 背景色：编辑器级的共享状态。
 *
 * ## 为什么要独立成模块
 *
 * 这两个颜色原先住在 `ContextOptionsBar` 的局部 state 里，只服务于参数栏中的
 * 填充控件。把色块移到左侧工具条下方（Photoshop 的习惯位置）之后，工具条和
 * 参数栏都要读写同一份值——继续放组件内部就会变成两份互不相关的数据：
 * 左下的色块变了，填充仍用旧颜色。
 *
 * 这里用极小的外部 store，而不是塞进 `EditorContextValue`：颜色是**工具的偏好**，
 * 不属于文档，不需要进历史、不需要随文档保存。
 */

const listeners = new Set<() => void>()

/**
 * 填充来源：用哪一份颜色/由选区生成形状。
 *
 * - `default`：把选区（无选区时整幅）转成形状图层，按当前类型上色
 * - `foreground` / `background`：沿用原有的位图填充（图层 + 蒙版）
 */
export type FillSource = 'default' | 'foreground' | 'background'

/** 填充类型。与 `Paint` 的三种变体一一对应。 */
export type FillKind = 'solid' | 'gradient' | 'radial' | 'pattern'

export interface PatternSelection {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}

interface FillColors {
  readonly foreground: string
  readonly background: string
  readonly source: FillSource
  readonly kind: FillKind
  /** 用户上传的图案源；为空时用内置斜纹。 */
  readonly pattern: PatternSelection | null
}

/*
 * 默认前景深色、背景白色。
 *
 * 与位图编辑的惯例一致：前景是要画上去的颜色，背景是"纸"。反过来的话，
 * 新建形状默认是白色，在白画布上等于什么都没画。
 */
let colors: FillColors = {
  foreground: '#1a1a1a',
  background: '#ffffff',
  source: 'default',
  kind: 'solid',
  pattern: null,
}

/** 读取当前颜色快照（供 `useSyncExternalStore`）。 */
export function getFillColors(): FillColors {
  return colors
}

/** 订阅颜色变化，返回取消函数。 */
export function subscribeFillColors(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

/** 设置前景色。 */
export function setFillForeground(color: string): void {
  if (color === colors.foreground) return
  colors = { ...colors, foreground: color }
  emit()
}

/** 设置背景色。 */
export function setFillBackground(color: string): void {
  if (color === colors.background) return
  colors = { ...colors, background: color }
  emit()
}

/** 切换填充来源。 */
export function setFillSource(source: FillSource): void {
  if (source === colors.source) return
  colors = { ...colors, source }
  emit()
}

/** 设置图案来源（用户上传后调用）。 */
export function setFillPattern(pattern: PatternSelection | null): void {
  colors = { ...colors, pattern }
  emit()
}

/** 切换填充类型。 */
export function setFillKind(kind: FillKind): void {
  if (kind === colors.kind) return
  colors = { ...colors, kind }
  emit()
}

/** 交换前景与背景色。 */
export function swapFillColors(): void {
  colors = { ...colors, foreground: colors.background, background: colors.foreground }
  emit()
}

/** 恢复默认黑白。 */
export function resetFillColors(): void {
  colors = { ...colors, foreground: '#1a1a1a', background: '#ffffff' }
  emit()
}

/**
 * 测试用：把颜色重置回初始值。
 *
 * 模块级 state 会跨用例泄漏，没有这个入口时相邻测试会互相影响。
 */
export function __resetFillColorsForTests(): void {
  colors = { foreground: '#1a1a1a', background: '#ffffff', source: 'default', kind: 'solid', pattern: null }
  emit()
}
