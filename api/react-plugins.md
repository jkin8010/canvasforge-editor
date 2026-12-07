<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/react-plugins/ · 版本 v0.4.2-alpha · 源文件 由 src 的公开导出类型生成 -->

# React 插件

> 主机侧扩展点：面板、工具、插件上下文与内置插件工厂。

- 导入路径：`@jkin8010/canvasforge-editor/react/plugins`
- 源码入口：`src/react/plugins/index.ts`
- 导出符号：60 个，来自 17 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（15）

### `createAdjustmentsPanelPlugin`

```ts
function createAdjustmentsPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:80`

### `createApngPanelPlugin`

```ts
function createApngPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/apng-panel.tsx:630`

### `createFillToolPlugin`

```ts
function createFillToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/fill-tool.tsx:77`

### `createHistoryPanelPlugin`

```ts
function createHistoryPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/history-panel.tsx:169`

### `createImageMetadataPanelPlugin`

```ts
function createImageMetadataPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:440`

### `createLayersPanelPlugin`

```ts
function createLayersPanelPlugin(options: { readonly menu?: LayerActionsMenuConfig } = {}): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1830`

### `createMagicBrushToolPlugin`

```ts
function createMagicBrushToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:245`

### `createMaskBrushToolPlugin`

```ts
function createMaskBrushToolPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:104`

### `createMasksPanelPlugin`

```ts
function createMasksPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1066`

### `createMoveToolPlugin`

```ts
function createMoveToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/move-tool.tsx:55`

### `createPenToolPlugin`

```ts
function createPenToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/pen-tool.tsx:149`

### `createPointerToolPlugin`

```ts
function createPointerToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:52`

### `createPropertiesPanelPlugin`

```ts
function createPropertiesPanelPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/properties-panel.tsx:507`

### `createSelectionToolPlugin`

```ts
function createSelectionToolPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/selection-tool.tsx:29`

### `createShapeToolsPlugin`

```ts
function createShapeToolsPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/shape-tools.tsx:87`

## 常量与实例（36）

### `ADJUSTMENTS_PANEL_PLUGIN_ID`

```ts
const ADJUSTMENTS_PANEL_PLUGIN_ID: "canvasforge.builtin.adjustments-panel"
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:78`

### `adjustmentsPanelDefinition`

```ts
const adjustmentsPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:69`

### `APNG_PANEL_PLUGIN_ID`

```ts
const APNG_PANEL_PLUGIN_ID: "canvasforge.builtin.apng-panel"
```

来源：`src/react/plugins/builtin/apng-panel.tsx:628`

### `apngPanelDefinition`

```ts
const apngPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/apng-panel.tsx:619`

### `EDGE_REFINE_TOOL_ID`

```ts
const EDGE_REFINE_TOOL_ID: "canvasforge.builtin.edge-refine"
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:26`

### `edgeRefineToolPresentation`

```ts
const edgeRefineToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:236`

### `FILL_TOOL_ID`

```ts
const FILL_TOOL_ID: "canvasforge.builtin.fill"
```

填充工具。

## 为什么单独做成工具

填充控件原先常驻在参数栏最左侧：不管当前在移动、选区还是裁切，那一排
颜色框和"前景填充/背景填充"按钮都在。它占了参数栏近一半宽度，把真正与
当前工具相关的参数挤出了可视区。

做成工具后，参数栏只在选中填充时才显示这些控件——这也是 Photoshop 的做法：
参数栏永远只回答"当前这个工具能调什么"。

来源：`src/react/plugins/builtin/fill-tool.tsx:17`

### `FILL_TOOL_PLUGIN_ID`

```ts
const FILL_TOOL_PLUGIN_ID: "canvasforge.builtin.fill-tool"
```

来源：`src/react/plugins/builtin/fill-tool.tsx:75`

### `fillToolPresentation`

```ts
const fillToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/fill-tool.tsx:65`

### `HISTORY_PANEL_ID`

```ts
const HISTORY_PANEL_ID: "canvasforge.builtin.history"
```

来源：`src/react/plugins/builtin/history-panel.tsx:7`

### `HISTORY_PANEL_PLUGIN_ID`

```ts
const HISTORY_PANEL_PLUGIN_ID: "canvasforge.builtin.history-panel"
```

来源：`src/react/plugins/builtin/history-panel.tsx:167`

### `historyPanelDefinition`

```ts
const historyPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/history-panel.tsx:158`

### `IMAGE_METADATA_PANEL_PLUGIN_ID`

```ts
const IMAGE_METADATA_PANEL_PLUGIN_ID: "canvasforge.builtin.image-metadata-panel"
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:438`

### `imageMetadataPanelDefinition`

```ts
const imageMetadataPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:429`

### `LAYERS_PANEL_PLUGIN_ID`

```ts
const LAYERS_PANEL_PLUGIN_ID: "canvasforge.builtin.layers-panel"
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1792`

### `layersPanelDefinition`

```ts
const layersPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1783`

### `MAGIC_BRUSH_TOOL_ID`

```ts
const MAGIC_BRUSH_TOOL_ID: "canvasforge.builtin.magic-brush"
```

魔法笔刷 与 边缘精修：两个**独立工具**。

## 为什么分开

它们是两种不同的判定：魔法笔刷按你涂抹的笔画重算前景/背景边界（保留或删除），
边缘精修针对毛发这类软边单独处理。合成一个工具再给个开关，等于让用户
先选工具再选模式，多一层心智负担。

参数放在顶部参数栏：工具条只负责"选哪个工具"，参数栏负责"这个工具调什么"。

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:25`

### `magicBrushToolPresentation`

```ts
const magicBrushToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:227`

### `MASK_BRUSH_TOOL_PLUGIN_ID`

```ts
const MASK_BRUSH_TOOL_PLUGIN_ID: "canvasforge.builtin.mask-brush-tool"
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:102`

### `maskBrushToolPresentation`

```ts
const maskBrushToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:94`

### `MASKS_PANEL_PLUGIN_ID`

```ts
const MASKS_PANEL_PLUGIN_ID: "canvasforge.builtin.masks-panel"
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1064`

### `masksPanelDefinition`

```ts
const masksPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1055`

### `MOVE_TOOL_PLUGIN_ID`

```ts
const MOVE_TOOL_PLUGIN_ID: "canvasforge.builtin.move-tool"
```

来源：`src/react/plugins/builtin/move-tool.tsx:53`

### `moveToolPresentation`

```ts
const moveToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/move-tool.tsx:44`

### `PEN_TOOL_ID`

```ts
const PEN_TOOL_ID: "canvasforge.builtin.pen"
```

钢笔工具：逐个落点画出一条路径，回到起点闭合。

## 为什么自己做

Leafer 提供了路径图元与内部编辑器框架，但**没有发布钢笔工具**：
`@leafer-in/editor` 里 `editInner` 的默认值写着 `"PathEditor"`，
而该类从未注册（只有 `TextEditor` 注册了）。所以"点几下落一条路径"
这件事没有任何现成实现可复用。

这里只做"折线钢笔"：单击落点，回到起点（或双击/Enter）闭合。
贝塞尔手柄留到内部编辑器那一步再谈——先把"能画出一条可编辑路径"做出来。

来源：`src/react/plugins/builtin/pen-tool.tsx:21`

### `PEN_TOOL_PLUGIN_ID`

```ts
const PEN_TOOL_PLUGIN_ID: "canvasforge.builtin.pen-tool"
```

来源：`src/react/plugins/builtin/pen-tool.tsx:147`

### `penToolPresentation`

```ts
const penToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/pen-tool.tsx:138`

### `POINTER_TOOL_ID`

```ts
const POINTER_TOOL_ID: "canvasforge.builtin.pointer"
```

指针工具：拖动**选区内部**的像素。

与"移动"的区别：移动工具拖的是整个图层（或平移画布），指针工具只搬运选区里的
那块像素——就像 PS 里在选区内按下并拖动。没有选区时它不接管任何手势。

来源：`src/react/plugins/builtin/pointer-tool.tsx:12`

### `POINTER_TOOL_PLUGIN_ID`

```ts
const POINTER_TOOL_PLUGIN_ID: "canvasforge.builtin.pointer-tool"
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:50`

### `pointerToolPresentation`

```ts
const pointerToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:41`

### `PROPERTIES_PANEL_PLUGIN_ID`

```ts
const PROPERTIES_PANEL_PLUGIN_ID: "canvasforge.builtin.properties-panel"
```

来源：`src/react/plugins/builtin/properties-panel.tsx:505`

### `propertiesPanelDefinition`

```ts
const propertiesPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/properties-panel.tsx:496`

### `SELECTION_TOOL_PLUGIN_ID`

```ts
const SELECTION_TOOL_PLUGIN_ID: "canvasforge.builtin.selection-tool"
```

来源：`src/react/plugins/builtin/selection-tool.tsx:27`

### `selectionToolPresentation`

```ts
const selectionToolPresentation: ToolPresentationDefinition
```

Selection 工具（CUT-01C 阶段 1）。

只接入工具状态与标志位：选中本工具时 `activeToolId === 'canvasforge.builtin.selection'`，
与 Mask Brush 天然互斥（单值 `activeToolId`），且 `canvas-viewport` 的既有映射会把
引擎交互模式切回 `'select'`（非 mask-brush / 非 move 的默认分支），因此蒙版画笔
模式不会残留。Marquee/Lasso 交互与选区 overlay、Draft History 属 CUT-02/03 与后续
阶段，本文件不引入。

来源：`src/react/plugins/builtin/selection-tool.tsx:19`

### `SHAPE_TOOLS_PLUGIN_ID`

```ts
const SHAPE_TOOLS_PLUGIN_ID: "canvasforge.builtin.shape-tools"
```

来源：`src/react/plugins/builtin/shape-tools.tsx:86`

### `shapeToolPresentations`

```ts
const shapeToolPresentations: ToolPresentationDefinition[]
```

来源：`src/react/plugins/builtin/shape-tools.tsx:77`

## 类型别名（9）

### `LayerActionsMenuConfig`

```ts
export interface LayerActionsMenuConfig {
  
  readonly actions?: readonly string[]
  
  readonly visible?: (actionId: string, context: LayerActionsMenuContext) => boolean
}
```

图层右键菜单的可配置项。

## 为什么需要它

菜单原有 16 项且全部常驻：条件不满足时只置灰。对熟悉 Photoshop 的用户可接受，
对普通用户则是主要困惑来源——满屏灰项让人以为功能坏了。

Host 需要能**裁剪**（`actions` 白名单）并**按条件隐藏**（`visible`），
而不只是置灰。默认值保持原行为（全部显示），所以既有使用方不受影响。

来源：`src/react/plugins/builtin/layer-actions-menu.tsx:42`

### `LayerActionsMenuContext`

```ts
export interface LayerActionsMenuContext {
  
  readonly layer: import('../../../core/index.js').EditorLayer | undefined
  
  readonly hasSelection: boolean
  
  readonly isImageLayer: boolean
  
  readonly isPngAsset: boolean
  
  readonly hasMask: boolean
}
```

传给 `visible` 谓词的上下文，避免调用方自行推导状态。

来源：`src/react/plugins/builtin/layer-actions-menu.tsx:58`

### `PanelDefinition`

```ts
export interface PanelDefinition {
  id: string
  title: string
  
  titleKey?: string
  component: ComponentType<PanelProps>
  defaultDock: 'right-top' | 'right-bottom'
  order?: number
  minSize?: number
}
```

来源：`src/react/plugins/types.ts:39`

### `PanelProps`

```ts
export interface PanelProps {
  panelId: string
}
```

来源：`src/react/plugins/types.ts:15`

### `ReactEditorPlugin`

```ts
export interface ReactEditorPlugin {
  id: string
  version: string
  setup(context: ReactPluginSetupContext): void | PluginCleanup
}
```

来源：`src/react/plugins/types.ts:50`

### `ReactPluginSetupContext`

```ts
export interface ReactPluginSetupContext {
  registerToolPresentation(definition: ToolPresentationDefinition): Unregister
  registerPanel(definition: PanelDefinition): Unregister
  
  registerObjectSelectionProvider(provider: ObjectSelectionProvider): Unregister
}
```

来源：`src/react/plugins/types.ts:56`

### `ToolIconProps`

```ts
export interface ToolIconProps {
  active: boolean
  disabled: boolean
}
```

来源：`src/react/plugins/types.ts:6`

### `ToolOptionsProps`

```ts
export interface ToolOptionsProps {
  toolId: string
}
```

来源：`src/react/plugins/types.ts:11`

### `ToolPresentationDefinition`

```ts
export interface ToolPresentationDefinition {
  toolId: string
  label: string
  
  labelKey?: string
  icon: ComponentType<ToolIconProps>
  order?: number
  disabled?: boolean
  optionsComponent?: ComponentType<ToolOptionsProps>
  
  groupId?: string
  
  groupLabelKey?: string
}
```

来源：`src/react/plugins/types.ts:19`
