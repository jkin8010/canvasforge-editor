<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/concepts/ · 版本 v0.4.2-alpha · 源文件 docs/guide/concepts.md -->

# 核心概念

六个概念决定了这个包的形状：文档、补丁、命令、历史、选择集、能力集。看懂它们，剩下的 API 都是排列组合。

## 文档（EditorDocument）

文档是一棵**纯数据**的树：没有类实例、没有 Blob 引用、没有循环引用，可以直接 `JSON.stringify`。

```ts
export interface EditorDocument {
  schemaVersion: 1
  id: string
  metadata: DocumentMetadata
  canvas: CanvasDefinition
  rootLayerIds: string[]
  layers: Record<string, EditorLayer>
  assets: Record<string, DocumentAsset>
  guides: GuideDefinition[]
  extensionData?: Record<string, unknown>
}
```

几个刻意的选择：

- `layers` 是**扁平字典**而不是嵌套树。`rootLayerIds` 加每个图层的父子引用表达层级，好处是按 id 取图层是 O(1)，补丁路径短，合并冲突小。
- `canvas.background` 是 `Paint`（solid / linear-gradient / radial-gradient / pattern），不是颜色字符串。透明画布就是 `{ kind: 'solid', color: 'transparent' }`。
- `metadata.revision` 是**乐观并发**的锚点：AI 提案、协同编辑都带 baseRevision，改错基线就拒绝，不玩"最后写入者赢"。
- `extensionData` 是宿主与实验能力的保留区。核心不读它，插件可以。

创建空文档用 `createEmptyDocument`：

```ts
import { createEmptyDocument } from '@jkin8010/canvasforge-editor/core'

const doc = createEmptyDocument({
  id: 'doc-1',
  name: '海报',
  width: 1080,
  height: 1440,
  background: '#0b0b0c',
})
```

`width` / `height` 必须为正，否则直接抛错——画布尺寸为 0 的文档在下游每一步都要特判，不如在入口拦住。

## 补丁（DocumentPatch）

所有变更都是补丁，没有"直接改对象"的 API：

```ts
export type DocumentPatch =
  | { op: 'add' | 'replace'; path: readonly DocumentPathSegment[]; value: unknown }
  | { op: 'remove'; path: readonly DocumentPathSegment[] }
```

三个 op 就够用，因为路径已经能表达"数组插入"（`['rootLayerIds', 0]` 的 `add` 即插入）。补丁同时是**撤销单位**、**协同单位**、**AI 提案单位**——这也是为什么历史面板只能读到摘要，读不到补丁本体：补丁是实现细节，暴露出去只会诱导调用方去猜结构。

## 命令（Command）与历史

命令是补丁的**语义封装**：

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

- `label` 是给用户看的（"调整亮度"），不是给日志看的。
- `mergeKey` 是连续操作的折叠键：同一个 key、在合并窗口内提交的命令会折叠成一条历史记录。拖动滑块改 20 次亮度，撤销一次回到拖动前——靠的就是它。
- 命令不自己改文档，只产出补丁交给 `CommandContext`；因此同一份命令能跑在浏览器、Node、MCP 会话里。

历史记录对外只有摘要：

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

`source` 区分 `'user'` / `'editor-agent'` / `'system'`：模型改的和人改的必须能分开审计，否则"谁动了我的图层"永远说不清。

## 选择集（SelectionDefinition）

选择不是"一个矩形"，而是可组合的定义：

```ts
export type SelectionDefinition =
  | { kind: 'raster'; assetId: string; width: number; height: number; bounds?: SelectionBounds }
  | { kind: 'vector'; path: readonly NormalizedPoint[]; fillRule: 'nonzero' | 'evenodd'; bounds?: SelectionBounds }
  | { kind: 'composite'; operation: Exclude<SelectionOperation, 'replace'>; left: SelectionDefinition; right: SelectionDefinition }
```

栅格选择来自像素掩码，矢量选择来自钢笔/魔棒路径，组合选择表达并、交、差。归一化坐标（0–1）让选择集与画布缩放解耦。

## 插件与能力集

两套插件模型，别混：

| 层 | 类型 | 注册什么 | 生效位置 |
| --- | --- | --- | --- |
| React | `ReactEditorPlugin` | 工具表现、面板、对象选择 Provider | 工作区 UI |
| 核心 | 命令 / action 注册表 | 命令、可复用操作 | 无头层与 UI 共用 |

能力集是第三条线：引擎与处理器都用 `ReadonlySet<Capability>` 声明"我会什么"，调用方先问再调。缺能力时正确的反应是隐藏入口或降级，而不是调用后 catch 一个 `operation-unsupported`。

```ts
const engine = engineFactory.create()
if (engine.capabilities.has('mask-brush')) {
  // 只有声明了才渲染对应工具
}
```

## 边界在哪

| 层 | 可以做 | 不该做 |
| --- | --- | --- |
| core | 定义文档、应用补丁、跑命令 | 碰 DOM、碰 React、碰 Canvas |
| engine | 把文档画出来、命中测试、导出 RGBA | 修改文档结构 |
| processor | 像素级运算、编码 | 持有文档、决定图层语义 |
| react | 组装 UI、注入插件、管理会话 | 在组件里实现图像算法 |

违反这条线的代价不是"不优雅"，而是无头路径直接失效：MCP 服务端、批处理、测试夹具全都建立在 core 不依赖 DOM 之上。
