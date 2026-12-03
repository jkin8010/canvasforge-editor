<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/document-model/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/document-model.md -->

# Canonical Document Model

- 状态：已实现
- 最后验证：2026-07-15
- 事实来源：`src/core/document`、`tests/core/document.test.ts`
- 关联：[用户文档模型](../02-information-architecture/document.md)、[旧文档导入](legacy-import.md)、[ADR 0001](../adr/0001-canonical-document-model.md)

## 原则

Fabric JSON 不是长期项目格式。`EditorDocument` 是版本化、引擎无关的持久化模型。

```ts
interface EditorDocument {
  schemaVersion: number
  id: string
  metadata: DocumentMetadata
  canvas: CanvasDefinition
  rootLayerIds: string[]
  layers: Record<string, EditorLayer>
  assets: Record<string, DocumentAsset>
  guides: GuideDefinition[]
  extensionData?: Record<string, unknown>
}
```

当前 Layer 变体包括 `image`、`text`、`shape`、`group` 和 `background`。Layer 具有稳定 ID、父子顺序、可见性、锁定、透明度、混合模式、尺寸、Transform 和类型载荷。

## 坐标与 Paint

`size` 表示未缩放的固有尺寸。`transform.x` 与 `transform.y` 定位标准化 `pivot`；缩放、旋转、斜切和翻转保持为独立字段。`pivot` 的 `{x: 0, y: 0}`、`{x: 0.5, y: 0.5}` 和 `{x: 1, y: 1}` 分别表示左上、中心和右下。

Canvas Background 与 Layer Fill 使用 `Paint` 联合类型：Solid、Linear Gradient、Radial Gradient 或引用 Asset 的 Pattern。文档不得保存 Engine 原生图像对象。

## Asset

Document 通过稳定 Asset ID 引用资源。Source 类型包括：

- `host`：由宿主插件解析的长期标识；
- `data`：Data URL 等可移植数据；
- `external`：兼容导入时保留的现有 URL。

运行时 URL 解析、上传与鉴权不属于文档模型。

## 版本与迁移

- `schemaVersion` 必填。
- Migration 必须确定、按顺序执行并由 Fixture 测试。
- 加载时先迁移，再创建 Engine Projection。
- 保存只写当前 Schema。
- 安全时保留未知 `extensionData`。
- 迁移失败不得覆盖原始项目。

当前已实现旧 legacy canvas/Fabric 格式的只读 Compatibility Importer，详见[旧文档导入](legacy-import.md)。

## History 边界

History 属于 Session，除非宿主明确单独存储。自动保存只序列化 `EditorDocument`，不包含 Selection、Viewport、Panel 状态或运行中的 Task。

交互 Preview 不应产生 History Entry；手势完成后提交一次 Command。Command Merge 仍未实现。

2026-10-12 补充：已有 Transaction/Interaction 基础，合并覆盖范围需按实际场景验证，不能把“Command Merge 未实现”当作没有事务。新 Mask/贴图子会话使用显式 Draft 和独立 HistoryScope，主文档只保存已确认状态；详见 [分层 History](scoped-history.md)。

## 待研究问题

- CanvasForge 是否需要 Page 或 Artboard 层级？
- Selection、Patch 与 Intent 哪些需要进入持久化模型？
- AI 生成过程应保存结果、过程还是可重放意图？

这些问题由产品研究决定，不能仅根据当前 TypeScript 类型作结论。
