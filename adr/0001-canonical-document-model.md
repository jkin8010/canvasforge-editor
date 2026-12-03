<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0001-canonical-document-model/ · 版本 v0.4.1-alpha · 源文件 docs/adr/0001-canonical-document-model.md -->

# ADR 0001：采用引擎无关的 Canonical Document Model

- 状态：Accepted
- 日期：2026-07-14

## 背景

旧 Editor 保存的数据与 Fabric.js 高度耦合。长期的专业编辑能力和可能的 Engine 变化需要稳定的产品文档模型。

## 决策

`EditorDocument` 是持久化事实来源。它具有版本，且与 Fabric 无关。Renderer Engine 投影 Canonical Model，只能拥有临时 Interaction Preview。

## 影响

现有项目需要 Compatibility Importer。Command 必须把变更提交到 Canonical Model。额外 Mapping Layer 会增加实现成本，但能避免 Renderer 成为永久产品 Schema。
