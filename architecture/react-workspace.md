<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/react-workspace/ · 版本 v0.4.0-alpha · 源文件 docs/04-editor-architecture/react-workspace.md -->

# React Workspace

- 状态：部分实现
- 最后代码核对：2026-10-12（接口与入口，非重新执行全部 E2E）
- 事实来源：`src/react`、`tests/react`、`tests/e2e/workspace-shell.spec.ts`
- 关联：[工作区信息架构](../02-information-architecture/workspace.md)、[Plugin](plugin.md)

`@jkin8010/canvasforge-editor/react` 导出可运行、可由 Plugin 扩展的 `EditorWorkspace`。它将注入的 Engine 安装到受 Photopea 启发的桌面布局中。

## 使用方式

```tsx
import { EditorWorkspace } from '@jkin8010/canvasforge-editor/react'
import '@jkin8010/canvasforge-editor/react/styles.css'
import { createFabricEngine } from '@jkin8010/canvasforge-editor/engine-fabric'
import { createEmptyDocument } from '@jkin8010/canvasforge-editor/core'

const document = createEmptyDocument({
  id: 'my-document',
  name: 'Untitled-1',
  width: 1280,
  height: 720,
  background: '#ffffff',
})

function App() {
  return (
    <EditorWorkspace
      engineFactory={createFabricEngine()}
      document={document}
    />
  )
}
```

React 与 React DOM 是 Peer Dependency，宿主必须提供一个兼容版本（`>=18.3 <20`）。

## Props

```ts
interface EditorWorkspaceProps {
  engineFactory: EngineFactory
  document: EditorDocument
  plugins?: readonly ReactEditorPlugin[]
  layoutStorage?: LayoutStorage
  className?: string
  theme?: 'dark' | 'light'
  documents?: readonly EditorDocument[]
  activeDocumentId?: string
  onActiveDocumentChange?(documentId: string): void
  processor?: ImageProcessor
  onDiagnostic?(diagnostic: EditorDiagnostic): void
}
```

- `engineFactory`：会话启动时创建 Engine；Identity 改变会重建 Session。
- `document`：Canonical Document；更新时调用 `engine.setDocument()`。
- `plugins`：注册 Tool 和 Panel 的 React Plugin。
- `layoutStorage`：保存 Dock Width、Split、Collapse 和 Panel Assignment。
- `onDiagnostic`：接收 Engine、Plugin、Panel 与 Layout Diagnostic。
- `documents`/`activeDocumentId`：多文档及切换入口；`processor`：可选像素处理能力；完整接口以 src/react/workspace/editor-workspace.tsx 为准。

## 当前已实现

- Contextual Options Bar 与 Undo/Redo Button
- Move、Text、Rectangle、Ellipse Tool
- 多 Document Tab/切换基础与 Canvas Viewport
- Selection 同步与 Active Tool State
- Layers Panel：选择、可见性与锁定
- Properties Panel：基础 Layer 属性编辑
- 右侧 Dock：Width、Split、Collapse、Keyboard Adjustment
- 默认 300px Dock、Layout Persistence 与 Light Theme Variables
- Desktop Minimum-size Guard、Panel Error Boundary、Engine Retry
- Playground 当前默认 Leafer，可选择 Fabric 和可选 WASM；浏览器测试入口需按实际参数校验
- Image/Mask Brush 工具及 Masks/Channels/Adjustments 面板基础
- History Panel：完整时间线、任意一步跳转、已撤销项回放与合并徽标
- Application Menu（Edit/Select/Image/Layer/View）与统一 Action Registry；Host 可用 `showMenuBar` / `actionRegistry` 覆盖

## 尚未实现或不完整

- Command Palette；快捷键仍直连 context，未由 `ActionDescriptor.shortcut` 派生
- Mask 叠加/强度、独立编辑子会话及正式 Rust 文件输出闭环
- 完整 Crop/Mosaic/其他滤镜和高级交互
- Panel 自由拖拽与 Floating
- Mobile 与 Tablet Layout
- 产品 Persistence、Asset、AI 和 Telemetry Service

## Layout Storage

Workspace 不直接读取 `localStorage`；只有 Playground 的 Browser Adapter 这样做。Layout Write 在 Drag 完成后合并，非法持久化 Layout 会回退到 Default。

## Plugin Extension

React Plugin 通过 Disposable Registry 注册 Tool Presentation 和 Panel。Setup Failure 会回滚失败 Plugin 的 Registration，并向 `onDiagnostic` 报告；其他 Plugin 继续运行。

## 产品边界

本页记录当前 React 实现，不决定最终 Workspace、Panel 或 Menu 结构。产品结构以[信息架构](../02-information-architecture/README.md)和竞品研究结论为准。
