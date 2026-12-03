<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/interaction/transform/ · 版本 v0.4.0-alpha · 源文件 docs/03-interaction/transform.md -->

# Transform 交互

- 状态：部分实现，高级变形研究保留
- 最后代码核对：2026-10-12
- 事实来源：Leafer/Fabric Bridge、Properties、transform-constraints 与 alignment-guides

## 研究范围

- Move、Resize、Rotate、Skew、Flip 与 Pivot
- 单选、多选、Group 与 Nested Object
- Snap、Guide、Alignment 与 Numeric Input
- Preview、Commit、Cancel 与 History Merge

## 候选状态机

```text
Idle
  → Select Tool / Handle
  → Pointer Down
  → Transform Preview
  → Commit Command | Cancel
  → History
```

## 当前基线

已有 Move、数值属性、Leafer 原生缩放/旋转/斜切事件和约束/对齐引导基础。不同 Adapter、Group 和组合变换的等价性仍需验收；贴图四角透视与网格是后续 E7 目标，不能与基础 Transform 混为已实现。

局部网格点变形不是普通 Transform 的 scale/rotate 扩展；它以图层或像素 Selection 为目标，进入独立 Warp Draft/History，规范和 DeepSeek 任务见[局部网格变形与 Agent 图像编辑](../04-editor-architecture/local-warp-and-agent-edit.md)。

## 待确认问题

- 一个连续拖动应产生几个 History Entry？
- Numeric Edit 与 Pointer Transform 如何合并？
- AI 生成的 Transform Patch 是否允许 Preview 和 Partial Accept？
