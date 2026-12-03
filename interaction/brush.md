<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/interaction/brush/ · 版本 v0.4.0-alpha · 源文件 docs/03-interaction/brush.md -->

# Brush 交互

- 状态：Mask Brush 部分实现，其他画笔研究保留
- 最后代码核对：2026-10-12
- 事实来源：src/react/plugins/builtin/mask-brush-tool.tsx、src/react/workspace/canvas-viewport.tsx、src/processor

## 研究范围

- Stroke、Pressure、Tilt、Spacing、Smoothing 与 Eraser
- Raster、Vector、Mask 与 Selection Brush
- Preview、Commit、Cancel、Undo 与 Memory Cost
- Desktop Pointer、Tablet Pen 与 Touch

## 待确认问题

- CanvasForge 的核心任务是否需要 Production Brush Engine？
- Brush 是直接绘制像素、编辑 Mask，还是表达 AI Intent？
- Stroke 应保存为 Pixel Result、Vector Path、Command 还是可重放 Intent？
- Engine Capability 与 Document Model 的最小边界是什么？

当前已有 Mask Brush 工具与 paint/erase/restore/refine 输入，以及本地轨迹预览/Processor 提交。近期重点是抠图修边而非通用绘画引擎。原始 Mask 转发、异步写回和独立子 History 按后续迭代补强；正确 Preview/Commit 语义见 [合成契约](../04-editor-architecture/image-composition-contract.md)。
