<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0005-agentic-editor-platform/ · 版本 v0.4.1-alpha · 源文件 docs/adr/0005-agentic-editor-platform.md -->

# ADR 0005：Agentic Editor 使用语义能力与事务作为公共边界

- 状态：Proposed
- 日期：2026-09-29

2026-10-12 整理：本 ADR 保留 Proposed 状态；通用 Agentic 方案已归档，不作为当前全自动 Agent 或 95% Compositor 对等的开发承诺。近期 AI 插件以 [当前协议](../04-editor-architecture/ai-plugin-architecture.md) 为准，现有 Core Command API 不因本文自动成为弃用接口。

## 背景

UserAgent 不应了解 Editor 的 Command、Fabric 或 Rust 对象。Editor 需要同时支持直接操作、EditorAgent、Host Agent 和可替换 UI，并保证这些入口拥有一致的预览、提交、撤销和冲突语义。

## 决策

Editor 对外暴露 Intent、Workflow、Capability、Proposed Patch 和 Runtime Transaction。Command 只属于 Runtime 内部。Toolbar、Panel、Shortcut、Canvas Interaction 和宿主页面都是可替换适配器。EditorAgent 不直接修改 Document，所有持久化修改通过 Runtime Transaction 提交。

AI、资产、持久化、计费和远程任务由 Host Plugin 提供；插件初期必须是构建时可信插件，不动态执行任意远程代码。

## 影响

Editor 的能力可以在没有默认 React Workspace 的情况下被调用和测试。Host 集成需要维护版本化协议、权限、成本、取消、超时和 provenance。功能实现成本会增加，但可以避免 UI、Agent 和 Engine 形成不可替换的耦合。
