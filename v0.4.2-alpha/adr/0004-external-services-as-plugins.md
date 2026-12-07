<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0004-external-services-as-plugins/ · 版本 v0.4.2-alpha · 源文件 docs/adr/0004-external-services-as-plugins.md -->

# ADR 0004：所有外部服务通过 Plugin 接入

- 状态：Accepted
- 日期：2026-07-14

## 背景

Persistence、Asset、AI、Telemetry 与 Authentication 因产品而异。固定 Host Adapter 虽然可以配置，但仍会把这些服务的存在与生命周期写死在 Editor Composition 中。

## 决策

Core 暴露 Typed Service Token 与 Service Registry。外部 Capability 由可信 Integration Plugin 安装。Plugin 可以注册 Service、Action、Panel、Menu、Task UI 与 Cleanup。Editor Core 不提供默认 Network Implementation。

宿主应用将分别提供 Persistence、Asset、AI 和可选 Telemetry Plugin。Standalone Playground 使用 Memory 或 Mock Plugin。

## 影响

只有 Standard Local Plugin 时 Editor 仍可运行。缺少可选 Service 只移除依赖功能。Integration 可以独立替换，但 Service Contract、Duplicate Provider、Plugin Ordering 与 Cleanup 必须由 Contract Test 约束。
