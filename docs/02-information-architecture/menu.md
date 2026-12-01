# Menu 信息架构

- 状态：待研究
- 最后代码核对：2026-10-12（非完整产品验收）
- 事实来源：Architecture Proposal；当前未实现 Application Menu

## 目标

定义全局 Command、Context Command、Tool Option、Shortcut、Command Palette 与 Agent Entry 之间的职责，避免同一操作在多处形成不一致语义。

## 待研究

- File、Edit、Image、Layer、Select、Filter、View 等传统 Menu 是否仍匹配 CanvasForge Task？
- 低频专业能力如何保持可发现，而不增加 Workspace 常驻复杂度？
- Menu、Context Menu、Shortcut 与 Agent 是否调用同一 Action？
- AI Intent 是独立入口、所有 Menu 的替代入口，还是互补入口？

## 当前状态

Context Options、Undo/Redo 和基础右键菜单已有代码；完整 Application Menu、Command Palette 与统一 Action Registry 尚待实现。历史“Context Menu 未实现”判断已过时，具体行为以现有 workspace/layer-actions-menu 代码为准。
