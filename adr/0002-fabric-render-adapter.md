<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0002-fabric-render-adapter/ · 版本 v0.4.1-alpha · 源文件 docs/adr/0002-fabric-render-adapter.md -->

# ADR 0002：将 Fabric.js 隔离在 Engine Contract 后

- 状态：Accepted
- 日期：2026-07-14

## 背景

旧 Editor 的 Tool、Command、React Component、Test 与 Saved Document 经常直接访问 Fabric Native Object，导致所有层依赖一个 Rendering Implementation。

## 决策

Fabric 访问限制在 `src/engine/fabric`。Core、Plugin 与 React UI 只使用版本化 `EditorEngine` Contract。公共 Contract 不包含 `getNativeEngine`、Native Object Reference、Engine-specific Option 或 Engine Serialization。

必需 Contract 覆盖 Lifecycle、Canonical Document Projection、Patch、Viewport、Hit Test、Selection、Export 和 Typed Event。Text Editing、Crop、Brush、Mask 与 Filter 使用可选 Capability Contract。Engine 通过 `EngineFactory` 在启动时选择，不支持运行时热切换。

## 影响

Tool 必须声明所需 Engine Capability，并在不支持时安全降级。每个 Engine Implementation 运行共享 Contract Tests。Fabric-specific Optimization 可以留在 Adapter 内部。支持第二个 Engine 前，必须清除现有 Native Object 泄漏。
