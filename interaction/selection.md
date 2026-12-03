<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/interaction/selection/ · 版本 v0.4.0-alpha · 源文件 docs/03-interaction/selection.md -->

# Selection 交互

- 状态：部分实现，待研究验证
- 最后验证：2026-07-15
- 事实来源：React Editor Context、Fabric Selection Event、Layers Panel
- 本页的图层 Selection 与像素 Selection 是两个不同概念；像素选区的算法契约见 [Image Composition Contract](../04-editor-architecture/image-composition-contract.md)。

## 当前基线

- Canvas Selection Event 转换为 Canonical Layer ID。
- Layers Panel 与 Canvas 共享 Selection State。
- Properties Panel 读取首个 Selected Layer。
- Layer 可见性或锁定变化通过 Document Patch 提交。

## 待定义行为

- Click、Shift-click、Marquee、Select All、Invert 与 Deselect 规则
- Group、Nested Layer、Locked Layer 和 Hidden Layer 的命中优先级
- 多选 Properties 与 Transform 的共同值语义
- Selection 与 AI Intent、Reference、Mask 的关系

## 目标状态机

```text
Idle → Pointer Down → Hit Test / Marquee → Preview Selection → Commit / Cancel
```

该状态机仍需竞品研究和实际交互验证，不能视为已实现规范。
