/**
 * 设计动作（Design Action）：人与 AI 共同表达意图的中间层。
 *
 * 为什么需要它：人的意图停不在参数级（「这个标题再醒目一点」对应多个参数解），
 * 而 AI 只会发裸补丁（replace /layers/r1/transform/x 10→20），人看了不知道在干什么。
 *
 * 动作夹在两者之间：
 * - 有语义（放大标题），人一说就懂；
 * - 有确定结果（expand 出具体补丁），机器能执行；
 * - 可枚举（candidates），所以系统可以「给选项」而不是「替用户决定」。
 *
 * 这一层同时是 gap 处置策略里第 2 级（给候选）的载体。
 */

import type { EditorDocument } from '../document/index.js'
import type { DocumentPatch } from '../document/patch.js'

export interface DesignActionContext {
  readonly document: EditorDocument
  /** 当前选中的图层 id；空数组表示没有选择。 */
  readonly selection: readonly string[]
  /**
   * 参照图层（可选）。
   *
   * 有些动作的语义必须有一个「相对谁」的答案——例如「对齐到那个标题」。
   * 给它留一个显式位置，而不是让动作去猜「用户最后点的是谁」：
   * headless 调用方没有点击顺序，UI 的选中顺序也不该变成隐式契约。
   * 拿不到参考时动作就不出现在候选里，符合「不知道就问，不猜」的降级策略。
   */
  readonly referenceLayerId?: string
}

/**
 * 一个可执行的候选。
 *
 * 注意 `expand` 必须是**纯函数**：同样的上下文展开同样的补丁。
 * 否则「预览后确认」与「直接应用」会出现不一致，而这正是我们要消除的那类问题。
 */
export interface DesignActionCandidate {
  readonly kind: string
  /** 面板上显示的短标签，例如「左对齐」。 */
  readonly label: string
  /** 一句话说明会改成什么，给人和 AI 读。 */
  readonly description: string
  expand(context: DesignActionContext): readonly DocumentPatch[]
}

/** 一个动作族（例如 align-to-canvas 下有 6 个候选）。 */
export interface DesignActionDefinition {
  readonly kind: string
  /** 动作族的人类可读名，例如「对齐到画布」。 */
  readonly label: string
  /** 当前上下文是否适用；不适用就不该出现在候选列表里。 */
  matches(context: DesignActionContext): boolean
  candidates(context: DesignActionContext): readonly DesignActionCandidate[]
}


const FIELD_LABELS: Record<string, string> = {
  x: 'X 坐标',
  y: 'Y 坐标',
  fontSize: '字号',
  opacity: '不透明度',
  visible: '可见性',
  name: '名称',
  text: '文本',
}

/**
 * 把补丁翻译成人能读的变更清单，用于动作悬停预览。
 *
 * 为什么不是"视觉预览"：视觉预览只有两条路——临时真改文档（会污染 History，
 * 或需要给核心加一个 preview 通道），或在画布上叠覆盖层（要动渲染管线）。
 * 两者成本都不低；而绝大多数误点是可以靠"看清会改成什么"避免的，
 * 所以先给信息预览，把昂贵的视觉预览留到确有需要时再做。
 */
export function describePatches(
  patches: readonly DocumentPatch[],
  document: EditorDocument,
): readonly string[] {
  return patches.map((patch) => {
    const layerId = typeof patch.path[1] === 'string' ? patch.path[1] : undefined
    const layerName = layerId ? (document.layers[layerId]?.name ?? layerId) : '文档'
    // 路径可能是 ['layers', id, 'fontSize'] 或 ['layers', id, 'transform', 'x']：
    // 嵌套字段要取最后一段，否则会把 'transform' 当成字段名，读出一个对象。
    const isNested = patch.path[2] === 'transform'
    const fieldPath = isNested ? patch.path[3] : patch.path[2]
    const field = typeof fieldPath === 'string' ? fieldPath : undefined
    const label = field ? (FIELD_LABELS[field] ?? field) : '值'

    if (patch.op === 'add') return layerName + ' · 新增 ' + label
    if (patch.op === 'remove') return layerName + ' · 移除 ' + label

    const before = field && layerId ? readField(document, layerId, field) : undefined
    const after = patch.value
    return layerName + ' · ' + label + '：' + stringifyValue(before) + ' → ' + stringifyValue(after)
  })
}

function readField(document: EditorDocument, layerId: string, field: string): unknown {
  const layer = document.layers[layerId] as unknown as Record<string, unknown> | undefined
  if (!layer) return undefined
  if (field === 'x' || field === 'y') {
    const transform = layer.transform as Record<string, unknown> | undefined
    return transform?.[field]
  }
  return layer[field]
}

function stringifyValue(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (value === undefined) return '—'
  return String(value)
}

const REGISTRY: DesignActionDefinition[] = []

export function registerDesignAction(definition: DesignActionDefinition): void {
  if (REGISTRY.some((entry) => entry.kind === definition.kind)) {
    throw new Error('DESIGN_ACTION_DUPLICATE: ' + definition.kind)
  }
  REGISTRY.push(definition)
}

/** 列出当前上下文里可用的动作族。 */
export function listApplicableActions(context: DesignActionContext): readonly DesignActionDefinition[] {
  return REGISTRY.filter((definition) => definition.matches(context))
}

/** 列出当前上下文里所有候选（扁平）。 */
export function listCandidates(context: DesignActionContext): readonly DesignActionCandidate[] {
  return listApplicableActions(context).flatMap((definition) => definition.candidates(context))
}

/** 按 kind + label 找候选；找不到返回 undefined（调用方据此报 ACTION_NOT_FOUND）。 */
export function findCandidate(context: DesignActionContext, kind: string, label: string): DesignActionCandidate | undefined {
  return listCandidates(context).find((candidate) => candidate.kind === kind && candidate.label === label)
}

const resetHooks: Array<() => void> = []

/**
 * 订阅「注册表被重置」事件。
 *
 * 幂等注册入口（如 ensureBuiltinDesignActions）用它清掉自己的 flag，
 * 这样重置后重新调用仍然生效——不用再要求测试额外调用一个 reset flag 的函数。
 *
 * 返回退订函数：订阅方持有的是进程级数组，HMR 或卸载时不退订会让闭包一直留着。
 */
export function onDesignActionsReset(hook: () => void): () => void {
  if (!resetHooks.includes(hook)) resetHooks.push(hook)
  return () => {
    const index = resetHooks.indexOf(hook)
    if (index >= 0) resetHooks.splice(index, 1)
  }
}

/** 仅供测试：清空注册表，并通知订阅方复位各自的幂等标志。 */
export function resetDesignActionsForTests(): void {
  REGISTRY.length = 0
  // 快照：hook 可以在回调里退订自己或别人，直接迭代活数组会跳过下一个 hook。
  for (const hook of [...resetHooks]) hook()
}
