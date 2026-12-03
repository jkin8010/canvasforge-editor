<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/core-model/ · 版本 v0.4.1-alpha · 源文件 docs/guide/core-model.md -->

# 核心模型：文档、补丁、命令

`core` 是不依赖 DOM 的那一半。这一页把它的数据结构与不变式讲透，剩下 343 个导出符号请查 [`core API`](../api/core.md)。

## EditorDocument

```ts
export interface EditorDocument {
  schemaVersion: 1
  id: string
  metadata: DocumentMetadata        // { name, createdAt, updatedAt, revision? }
  canvas: CanvasDefinition          // { width, height, background: Paint }
  rootLayerIds: string[]
  layers: Record<string, EditorLayer>
  assets: Record<string, DocumentAsset>
  guides: GuideDefinition[]
  extensionData?: Record<string, unknown>
}
```

不变式（`validateLayerTree` 可校验）：

1. `rootLayerIds` 里每个 id 都在 `layers` 中，且对应图层的 `parentId === null`。
2. 每个图层的 `parentId` 要么为 `null`，要么指向一个 `type === 'group'` 的图层，并且该组的 `childIds` 里包含它。
3. 图层树无环；每个图层最多出现在一个父容器的子列表里一次。
4. `canvas.background` 永远是一个 `Paint` 对象，不是字符串。透明背景是 `{ kind: 'solid', color: 'transparent' }`。

## 图层

所有图层共有 `BaseLayer`：

```ts
export interface BaseLayer {
  id: string
  type: EditorLayerType
  name: string
  parentId: string | null
  visible: boolean
  locked: boolean
  opacity: number
  blendMode: BlendMode
  size: LayerSize                  // { width, height }
  transform: Transform
  mask?: LayerMask
  clipping?: ClippingMask
  adjustments?: AdjustmentDefinition[]
}

export interface Transform {
  x: number; y: number
  scaleX: number; scaleY: number
  rotation: number
  skewX: number; skewY: number
  flipX: boolean; flipY: boolean
  pivot: NormalizedPoint           // 0–1 归一化，{0.5,0.5} 即中心
}
```

| type | 额外字段 | 说明 |
| --- | --- | --- |
| `image` | `assetId` | 位图，实际字节在 `assets` 里 |
| `text` | `text`、`fontFamily`、`fontSize`、字重等 | 省略字重等同 400 |
| `shape` | 形状点与填充 | 矢量图形 |
| `group` | `childIds` | 容器，自身不产生像素 |
| `background` | — | 画布底色层 |

关键取舍：`pivot` 是**归一化**的，`size` 仍是像素。这样缩放画布不会改变锚点语义，而图层的物理尺寸又不必来回换算。

## 补丁

```ts
export type DocumentPatch =
  | { op: 'add' | 'replace'; path: readonly DocumentPathSegment[]; value: unknown }
  | { op: 'remove'; path: readonly DocumentPathSegment[] }
```

路径是"从文档根出发的键序列"，所以改画布宽度就是：

```ts
{ op: 'replace', path: ['canvas', 'width'], value: 1920 }
```

不要自己拼路径——官方提供了图层操作的补丁工厂，它们已经处理了父子顺序、`childIds` 与 `rootLayerIds` 的差别：

```ts
import {
  createRenameLayerPatches,
  createReorderLayerPatches,
  createMoveLayerPatches,
  createDeleteLayerPatches,
  createDuplicateLayerPatches,
} from '@jkin8010/canvasforge-editor/core'

createRenameLayerPatches(doc, 'layer-1', '背景层')   // DocumentPatch[]
createReorderLayerPatches(doc, 'layer-1', 'layer-2')
createMoveLayerPatches(doc, 'layer-1', 'up')        // 'up' | 'down'
```

> [!IMPORTANT]
> 补丁应用器只走**自有属性**，并且拒绝 `__proto__` / `constructor` / `prototype` 作为路径段。项目文件可能来自外部，路径就是攻击面——这条规则在宿主自己实现应用器时必须照抄。

两种实现方式，按场景选：

```ts
// 不可变编辑器（React 状态、撤销栈）——克隆后原地应用
function applyPatchesImmutable(doc: EditorDocument, patches: readonly DocumentPatch[]): EditorDocument {
  const next = structuredClone(doc)
  for (const patch of patches) applyInPlace(next, patch)
  return next
}

// 事务式（CommandContext）——订阅方在事务提交后统一收到通知
```

## 命令与历史

```ts
export interface Command {
  readonly id: string
  readonly label: string
  readonly mergeKey?: string
  execute(context: CommandContext): Promise<void>
  undo?(context: CommandContext): Promise<void>
}

export interface CommandContext {
  getDocument(): EditorDocument
  applyPatches(patches: readonly DocumentPatch[]): Promise<void>
}
```

`CommandManager` 负责把命令变成事务：

```ts
import { CommandManager, type Command, type CommandContext } from '@jkin8010/canvasforge-editor/core'

const manager = new CommandManager({ getDocument: () => store.get(), applyPatches: store.apply })
```

- `execute(command, patches, { baseRevision?, mergeKey? })`：普通用户操作。
- `executeWorkflow(command, patches, { kind, source, baseRevision })`：`kind` 取 `'workflow'` 或 `'ai-result'`，`source` 取 `'user'` / `'editor-agent'` / `'system'`。归因进历史记录，撤销面板能显示"AI 提案已应用"，而不是假造成用户操作。
- `baseRevision` 做乐观并发：文档 `metadata.revision` 对不上就拒绝，不静默覆盖。

连续的同类操作靠 `mergeKey` 折叠：滑块拖动期间每条命令用同一个 key，历史里只留一条，`mergeCount` 记折叠次数。

历史对外只暴露摘要：

```ts
export interface HistoryEntrySummary {
  readonly label: string
  readonly id: string
  readonly kind: HistoryTransactionKind
  readonly source: HistoryTransactionSource
  readonly affectedLayerIds: readonly string[]
  readonly mergeCount: number
}
```

其余状态（`canUndo` 等）见 `HistoryState`。

## 项目文件

项目文件是一个带版本信封的 JSON，不是"随便 dump 一下文档"：

```ts
export interface ProjectManifest {
  format: 'canvasforge-project'
  version: 1
  document: EditorDocument
  preview?: { assetId?: string; width?: number; height?: number }
  agentProvenance?: readonly Record<string, unknown>[]
}
```

```ts
import { createProjectWriter, createProjectReader, readProjectDocument } from '@jkin8010/canvasforge-editor/core'

const blob = await createProjectWriter().write({ document: doc })   // application/canvasforge-project+json
const manifest = await createProjectReader().read(blob)
const restored = await readProjectDocument(blob)                     // 只要文档
```

解析会 fail closed，错误文本是契约的一部分：

| 情况 | 错误 |
| --- | --- |
| JSON 坏了 | `Invalid project manifest: malformed JSON` |
| `format` 不对 | `Invalid project manifest: unsupported format` |
| `version` 不认识 | `Unsupported project version: <n>` |
| 缺合法文档 | `Invalid project manifest: missing document` |

`agentProvenance` 是刻意留的空数组：模型改过什么、用哪个提示词、命中哪个资产，全部原样存进项目，出问题时能复盘。

## 资产

```ts
export interface DocumentAsset {
  id: string
  kind: 'image' | 'font'
  mimeType: string
  source: HostAssetSource | DataAssetSource | ExternalAssetSource | LocalAssetSource
  width?: number
  height?: number
  checksum?: string
  revision?: number
}
```

文档里**不存字节**，只存引用。字节由宿主提供：`registerLocalAssetLoader` 注册加载器，`resolveDocumentAssetUrl` / `hasLocalAssetUrl` / `registerLocalAssetUrl` / `releaseLocalAssetUrl` 管理对象 URL 生命周期，`clearLocalAssetUrls` 做整体回收。`checksum` + `revision` + `assertAssetRevision` 用来拦住"A 任务覆盖了 B 任务刚写的同一张图"。

## 选择集

```ts
import { createSelectionFromMask, combineSelection, validateSelectionDefinition } from '@jkin8010/canvasforge-editor/core'

const selection = createSelectionFromMask({ assetId: 'mask-1', width: 1024, height: 1024 })
const union = combineSelection(selection, other, 'add')
if (!validateSelectionDefinition(union)) throw new Error('选择集不合法')
```

选择集可以是栅格（来自像素掩码）、矢量（来自路径）或组合。粒度差异由 `SelectionDefinition` 的三个变体表达，调用方不必把所有选择都光栅化。

## 设计动作

`DesignActionDefinition` + `registerDesignAction` 是"插件的命令注册表"：一个 action 声明自己适用的对象、生成候选、执行时产出补丁。`listApplicableActions` 按当前选择集过滤，`registerBuiltinDesignActions()` 装配内置的那批。

```ts
import { registerBuiltinDesignActions, listApplicableActions } from '@jkin8010/canvasforge-editor/core'

registerBuiltinDesignActions()
const applicable = listApplicableActions(selection, doc)
```

## 校验清单

写数据前跑一遍，比在渲染层 debug 便宜：

- `validateLayerTree(document)`：树结构与引用完整性。
- `validateSelectionDefinition(selection)`：选择集合法。
- `validateBlendMode(mode)` / `isBlendMode(mode)`：混合模式白名单，`toCanvasBlendMode` 转成 canvas 认识的名字。
- `assertAssetRevision(asset, revision)`：资产版本冲突。
