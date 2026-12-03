<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/ · 版本 v0.4.0-alpha · 源文件 docs/adr/README.md -->

# Architecture Decision Records

- 状态：维护中
- 最后整理：2026-10-12

| ADR | 状态 | 决策 | 当前规范 |
| --- | --- | --- | --- |
| [0001](0001-canonical-document-model.md) | Accepted | 使用 Engine-independent Canonical Document | [Document Model](../04-editor-architecture/document-model.md) |
| [0002](0002-fabric-render-adapter.md) | Accepted | 将 Fabric.js 隔离在 Engine Contract 后 | [Engine](../04-editor-architecture/engine.md) |
| [0003](0003-git-based-consumption.md) | Accepted | 内部 Package 使用 Git Tag 或 Commit | [总体架构](../04-editor-architecture/overview.md) |
| [0004](0004-external-services-as-plugins.md) | Accepted | 外部 Service 全部通过 Plugin 接入 | [Plugin](../04-editor-architecture/plugin.md) |
| [0005](0005-agentic-editor-platform.md) | Proposed | Agentic 语义能力，保留提案历史 | [AI 插件](../04-editor-architecture/ai-plugin-architecture.md) |
| [0006](0006-history-transaction-model.md) | Proposed | 用户事务粒度，独立子栈见 0007 | [分层 History](../04-editor-architecture/scoped-history.md) |
| [0007](0007-scoped-edit-history.md) | Accepted（目标） | 主 History 与 Mask/贴图独立子会话 | [分层 History](../04-editor-architecture/scoped-history.md) |
| [0008](0008-rust-file-codecs.md) | Accepted（约束） | PNG/APNG 与 .mopng 编解码由 Rust 实现 | [Rust 复用](../04-editor-architecture/rust-wasm-reuse-architecture.md) |

ADR 记录已经接受的关键技术决定。产品研究发现新证据时，应新增 ADR 或显式替代旧 ADR，而不是静默改写历史决定。
