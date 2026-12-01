/**
 * 钢笔工具的偏好与「工作路径」。
 *
 * ## Path 与 Shape 的区别（对齐 Photoshop）
 *
 * - **Shape**：落下的路径成为**图层**，参与图层顺序、蒙版、导出。
 * - **Path**：只留一条**工作路径**，不进图层列表。它是一次性的构造线——
 *   用来描边、转选区、做蒙版源，但本身不参与合成。
 *
 * 这个区分很重要：只想要一条辅助线时，不该被迫多出一个图层。
 *
 * 工作路径是**编辑器级临时状态**，不进文档、不进历史、不随工程保存——
 * 与 PS 的 Work Path 行为一致（未命名的工作路径不会被保存）。
 */

export type PenMode = 'path' | 'shape'
export type PenNodeMode = 'draw' | 'add' | 'delete' | 'edit'

export interface WorkPath {
  /** 图层局部坐标下的 SVG path 字符串。 */
  readonly pathData: string
  /** 工作路径左上角在文档中的位置。 */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const listeners = new Set<() => void>()

interface PenState {
  readonly mode: PenMode
  readonly nodeMode: PenNodeMode
  readonly workPath: WorkPath | null
}

let state: PenState = { mode: 'shape', nodeMode: 'draw', workPath: null }

export function getPenState(): PenState {
  return state
}

export function subscribePenState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

/** 切换 Path / Shape。 */
export function setPenMode(mode: PenMode): void {
  if (mode === state.mode) return
  state = { ...state, mode }
  emit()
}

/** 切换节点编辑模式：绘制 / 添加 / 删除 / 编辑。 */
export function setPenNodeMode(nodeMode: PenNodeMode): void {
  if (nodeMode === state.nodeMode) return
  state = { ...state, nodeMode }
  emit()
}

/** 写入（或清除）工作路径。 */
export function setWorkPath(workPath: WorkPath | null): void {
  state = { ...state, workPath }
  emit()
}

/** 测试用：恢复初始状态。 */
export function __resetPenStateForTests(): void {
  state = { mode: 'shape', nodeMode: 'draw', workPath: null }
  emit()
}
