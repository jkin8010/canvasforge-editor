<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/information-architecture/workspace/ · 版本 v0.4.0-alpha · 源文件 docs/02-information-architecture/workspace.md -->

# Workspace 信息架构

- 状态：部分实现，待研究验证
- 最后代码核对：2026-12-02（非完整产品验收）
- 事实来源：[React Workspace](../04-editor-architecture/react-workspace.md)

## 当前基线

```text
Menu Bar（Edit / Select / Image / Layer / View）
Context Options + Undo / Redo
Tools │ Document Tab + Canvas │ Properties / Layers Dock
Status
```

当前已有多文档管理和切换基础，包含 Application Menu、Tool Rail、Context Options、Canvas、右侧 Dock、Properties、Layers、Masks、Channels 和 Status。Command Palette 与 File 类文档生命周期入口仍待实现；优先服务抠图和贴图流程。

## 目标

以核心 User Task 决定 Workspace，而不是直接复制 Photopea 的区域。每个区域必须回答：服务什么任务、何时出现、占用多少注意力、关闭后是否影响任务连续性。

## 待研究

- 全局 Menu 是否是主要入口，还是 Command Palette/Agent 更重要？
- AI Conversation 应作为固定 Panel、临时 Task Surface 还是独立 Workspace？
- Canvas 与多 Panel 如何在窄屏上保持任务连续性？
- Document Tab 是否需要支持多个 Document、View 或 Variant？

## 技术边界

布局实现、Plugin Registration 与 `LayoutStorage` 参见 [React Workspace](../04-editor-architecture/react-workspace.md)。
