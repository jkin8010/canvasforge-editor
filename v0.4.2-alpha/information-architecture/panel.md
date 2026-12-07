<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/information-architecture/panel/ · 版本 v0.4.2-alpha · 源文件 docs/02-information-architecture/panel.md -->

# Panel 信息架构

- 状态：部分实现，待研究验证
- 最后验证：2026-07-15
- 事实来源：当前 Properties、Layers 与 Dock 实现

## 当前基线

- 右侧 Dock 分为上下两个区域。
- 默认上方为 Properties，下方为 Layers。
- 支持 Dock Width、Split、Collapse 与持久化。
- Panel 由 React Plugin Registry 注册并使用 Error Boundary 隔离。

## 产品问题

- 哪些信息必须持续可见，哪些只在 Selection 或 Tool 激活时出现？
- Properties、Layers、History、Asset、AI 如何避免争夺同一 Dock？
- Panel 是功能分类，还是围绕 Task 的临时工作空间？
- Collapse、Tab、Split、Floating 与 Preset 的最小必要集合是什么？

## 当前限制

尚无 Panel Tab Group、自由拖拽、Floating、History、Asset 或 AI Panel。当前布局是实现基线，不是最终 Panel Taxonomy。
