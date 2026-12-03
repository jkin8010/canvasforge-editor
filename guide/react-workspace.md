<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/react-workspace/ · 版本 v0.4.1-alpha · 源文件 docs/guide/react-workspace.md -->

# React 工作区

`@jkin8010/canvasforge-editor/react` 提供一个装好的编辑器外壳。默认你会得到菜单栏、工具栏、画布、右侧双栏面板、历史与导出控件——不用一行布局代码。

> [!NOTE]
> 别忘记样式：`import '@jkin8010/canvasforge-editor/react/styles.css'`。没有它面板会堆在画布下面。

## EditorWorkspace

```tsx
<EditorWorkspace
  engineFactory={engineFactory}
  document={doc}
  plugins={plugins}
  builtinPluginOptions={{ layersMenu: myLayersMenu }}
  showMenuBar
  showExportControls
  theme="dark"
  layoutStorage={storage}
  actionRegistry={registry}
  onActionError={(error, actionId) => report(error, actionId)}
  onDiagnostic={(d) => log(d.code, d.message)}
/>
```

| prop | 类型 | 说明 |
| --- | --- | --- |
| `engineFactory` | `EngineFactory` | 必填。**必须保持引用稳定**，否则画布反复重建 |
| `document` | `EditorDocument` | 初始文档 |
| `plugins` | `readonly ReactEditorPlugin[]` | 追加插件；内置 12 个插件始终存在，见下文 |
| `builtinPluginOptions` | `EditorBuiltinPluginOptions` | 目前只有 `layersMenu`（图层菜单配置） |
| `showMenuBar` / `showExportControls` | `boolean` | 关掉即隐藏对应区域 |
| `actionRegistry` | `ActionRegistry` | 复用外层注册表；不传则内部新建 |
| `layoutStorage` | `LayoutStorage` | 面板布局持久化，见下文 |
| `theme` | `'dark' \| 'light'` | 顶层主题令牌 |
| `onDiagnostic` | `(d: EditorDiagnostic) => void` | 引擎/插件诊断出口 |
| `documents` / `activeDocumentId` | `readonly EditorDocument[]` / `string` | 多文档模式 |
| `className` | `string` | 挂到根节点 |

## 内置插件

默认注册 12 个，id 常量可直接用于判断或覆盖：

| 插件 | 工厂 | id 常量 |
| --- | --- | --- |
| 移动 | `createMoveToolPlugin` | `MOVE_TOOL_PLUGIN_ID` |
| 指针 | `createPointerToolPlugin` | `POINTER_TOOL_PLUGIN_ID` |
| 填充 | `createFillToolPlugin` | `FILL_TOOL_PLUGIN_ID` |
| 钢笔 | `createPenToolPlugin` | `PEN_TOOL_PLUGIN_ID` |
| 魔棒 | `createMagicBrushToolPlugin` | `MAGIC_BRUSH_TOOL_ID` / `EDGE_REFINE_TOOL_ID` |
| 掩码笔刷 | `createMaskBrushToolPlugin` | `MASK_BRUSH_TOOL_PLUGIN_ID` |
| 选择 | `createSelectionToolPlugin` | `SELECTION_TOOL_PLUGIN_ID` |
| 形状工具 | `createShapeToolsPlugin` | — |
| 图层面板 | `createLayersPanelPlugin({ menu })` | `LAYERS_PANEL_PLUGIN_ID` |
| 属性面板 | `createPropertiesPanelPlugin` | `PROPERTIES_PANEL_PLUGIN_ID` |
| 图像元数据 | `createImageMetadataPanelPlugin` | `IMAGE_METADATA_PANEL_ID` 风格常量见 API 参考 |
| APNG 面板 | `createApngPanelPlugin` | `APNG_PANEL_PLUGIN_ID` |

> [!WARNING]
> `plugins` 是**追加**语义（`[...builtin, ...plugins]`），不能用来删除或替换内置插件。要改内置行为，改它的配置项（如 `builtinPluginOptions.layersMenu`），或在插件 setup 里注册同 id 的展示定义去覆盖。

## 写一个插件

```ts
import type { ReactEditorPlugin } from '@jkin8010/canvasforge-editor/react'

export const myPanelPlugin: ReactEditorPlugin = {
  id: 'my-panel',
  version: '1.0.0',
  setup(ctx) {
    const unregisterPanel = ctx.registerPanel({
      id: 'my-panel',
      title: '我的面板',
      component: MyPanel,
      defaultDock: 'right-bottom',
      order: 10,
    })
    const unregisterTool = ctx.registerToolPresentation({
      toolId: 'my-tool',
      label: '我的工具',
      icon: MyIcon,
    })
    return () => { unregisterTool(); unregisterPanel() }
  },
}
```

`setup` 返回的函数在插件清理时调用。注册函数各自返回反注册器，**两条路径都要接**：热更新时只断开一半比完全不注册更难查。

`ReactPluginSetupContext` 三件事：`registerToolPresentation`、`registerPanel`、`registerObjectSelectionProvider`（对象级选择来源，用于"点画布上的元素"这类交互）。

## 布局持久化

```ts
import { createDefaultWorkspaceLayout, createBrowserLayoutStorage } from '@jkin8010/canvasforge-editor/react'

const storage = createBrowserLayoutStorage(window.localStorage)
const fallback = createDefaultWorkspaceLayout()
```

`WorkspaceLayout` 记录右侧栏宽度、折叠状态、上下两个面板槽位与隐藏面板列表。`LayoutStorage` 只有 `load(key)` / `save(key, layout)` 两个方法，可以同步也可以返回 Promise——`MemoryLayoutStorage` 适合测试与无 localStorage 的环境。

> [!TIP]
> `localStorage` 在隐私模式、iframe 沙箱里会直接抛 `SecurityError`。工作区内部用 `resolveLocalStorage()` 探测并降级为内存存储；自己装配时也别假设它一定可用。

## 会话与底层 Provider

`EditorWorkspace` 内部由 `EditorSessionProvider` 管引擎生命周期，你的组件可以用 `useEditorSession()` 读：

```ts
const { status, setMountElement, retry } = useEditorSession()
```

| status | 含意 | 正确反应 |
| --- | --- | --- |
| 就绪 | 引擎已挂载、文档已下发 | 正常渲染 |
| 挂载失败 | 容器或引擎初始化失败 | 提供 `retry()` 按钮，别自动无限重试 |
| 降级 | 引擎缺能力 | 隐藏对应工具入口 |

要更细的控制（processor、初始选择、键盘作用域、AI Provider、补丁回传）用 `EditorProvider`：

```tsx
<EditorProvider
  engineFactory={engineFactory}
  document={doc}
  processor={processor}
  initialSelection={[]}
  keyboardScopeId="workspace"
  jobScopeId="jobs"
  onDocumentChange={(next) => setDoc(next)}
  onApplyPatchesReady={(apply) => { store.bind(apply) }}
  onActionError={(error, actionId) => report(error, actionId)}
>
  <EditorWorkspace engineFactory={engineFactory} document={doc} />
</EditorProvider>
```

## 动作注册表

```ts
import { ActionRegistry } from '@jkin8010/canvasforge-editor/react'

const registry = new ActionRegistry()
registry.registerAll(myActions)   // 重复 id 会抛 'Action "x" is already registered'
```

`revision` getter 用于订阅变更。把同一个 registry 同时交给 `EditorWorkspace` 的菜单与自定义快捷键，才不会出现"菜单能点、快捷键不响应"。

## 诊断怎么读

`EditorDiagnostic` = `{ category, code, message, cause? }`。`code` 稳定、`message` 可能随版本改写，日志与埋点用 `code`。`cause` 保留原始错误链，别在上报前把它拍平。
