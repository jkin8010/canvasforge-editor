<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/legacy-import/ · 版本 v0.4.0-alpha · 源文件 docs/04-editor-architecture/legacy-import.md -->

# 旧文档导入

- 状态：已实现
- 最后验证：2026-07-15
- 事实来源：`src/core/legacy`、`tests/core/legacy-*.test.ts`
- 关联：[Canonical Document Model](document-model.md)

Core Package 可以在不加载 Fabric.js 的情况下导入旧 legacy canvas/Fabric JSON。Parse 与 Conversion 是确定、无网络、无存储副作用的过程。

```ts
import { importLegacyDocument } from '@jkin8010/canvasforge-editor/core'

const result = importLegacyDocument(source, {
  documentId: 'project-123',
  name: 'Imported project',
  now: '2026-07-14T09:00:00.000Z',
})
```

Envelope 无效时返回 Error 且不产生 Partial Document；成功时返回 Canonical Document 与可恢复 Warning。

## 对象映射

| Fabric Type | Canonical Layer | 说明 |
| --- | --- | --- |
| `Image` | `image` | 从 Data URL 或 External URL 创建 Asset |
| `IText`、`Textbox` | `text` | 映射 Text、Font、Size、Fill、Align |
| `Rect` | `shape/rectangle` | 映射 Fill、Stroke、Stroke Width |
| `Circle`、`Ellipse` | `shape/ellipse` | 以 Radius 或 `rx`/`ry` 补充尺寸 |
| `Polygon` | `shape/polygon` | Raw Point 保存在 Legacy Extension Data |
| `Path` | `shape/path` | 保留 String Path 或确定性 JSON |
| `Group` | `group` | 递归导入并保持子项顺序 |

未知 Type 会跳过 Canonical Layer Tree，并产生 `unsupported-object` Warning。

## ID、顺序与坐标

Layer ID 依次取 `object.id`、`object.data.id`、`legacy-layer-<depth>-<index>`。Root 与 Child Array 顺序保持不变；Duplicate ID 会产生 Warning，而不是覆盖已有 Layer。

Fabric `left`、`top` 与 Origin 映射到 Canonical Position 和 Normalized Pivot；Width、Height、Scale、Angle、Skew 与 Flip 分别保存。

## Background

Importer 支持 Solid、Linear Gradient、Radial Gradient 与 Pattern Background。非法 Gradient 或 Pattern 回退到 `backgroundColor` 并产生 `invalid-background` Warning。External URL 不会下载，Data URL 保持可移植。

## Warning 与恢复

支持 `unsupported-object`、`missing-image-source`、`duplicate-layer-id` 和 `invalid-background`。Raw Fragment 与 Source Path 保存在 `extensionData['canvasforge.legacy.fabric']`，使未知数据保持可恢复。

Host 必须保留原始 Project Payload，直到显式迁移成功并完成保存；Importer 不会覆盖输入。
