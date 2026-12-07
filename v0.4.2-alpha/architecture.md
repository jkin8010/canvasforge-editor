<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/README.md -->

# Editor 架构

- 更新：2026-12-02
- 事实来源：`src/core`、`src/engine`、`src/react`、`src/processor`、`tests/**`
- 关联：[ADR 索引](../adr/README.md)、[信息架构](../02-information-architecture/README.md)、[交互模型](../03-interaction/README.md)

本目录描述编辑器的技术边界与实现状态。凡标注「已实现」的条目，都能在代码与测试中找到对应；
标注「目标」的条目是设计意图，不以文档为完成证据。

下表状态必须与每篇文档开头的「状态」行一致；两者不一致时以子文档与代码为准，并回改本表。

## 全局视图

| 文档 | 状态 | 内容 |
| --- | --- | --- |
| [总体架构](overview.md) | 部分实现 | 分层、依赖方向与模块职责；未完成项见该文「尚未完成」 |
| [Canonical Document Model](document-model.md) | 已实现 | `EditorDocument`、Revision、事务语义 |
| [Engine Contract](engine.md) | 已实现 | 引擎适配边界与共享 Contract Test Suite |
| [Plugin](plugin.md) | 部分实现 | Typed Service Token 与生命周期已实现；Tool/Serializer Contribution 待补 |
| [React Workspace](react-workspace.md) | 部分实现 | 工作台、Dock 与布局持久化；Menu/Panel 缺口见该文 |
| [I18n 架构](i18n-architecture.md) | 已实现 | 语言协商、bundle 组织与文案约束 |
| [Scoped History](scoped-history.md) | 部分实现 | Mask 精修参数草稿已有独立子栈；变形/贴图与 Provider 路由待接 |
| [Command](command.md) | 部分实现 | 命令、合并、跳转与 Action Registry 已落地；手势合并与 Conflict Policy 待做 |
| [Application Menu 与 Action Registry](../02-information-architecture/menu.md) | 已实现 | 五菜单、动作注册表与键盘模型 |

## 像素与导出

| 文档 | 状态 | 内容 |
| --- | --- | --- |
| [Rust/WASM Processor 架构](rust-wasm-image-processor-architecture.md) | 已实现 | 处理器协议、错误模型与产物生成 |
| [Rust/WASM 复用架构](rust-wasm-reuse-architecture.md) | 拟议基线 | 同一套算法在浏览器外复用的边界 |
| [Image Composition Contract](image-composition-contract.md) | 目标规范 | Mask、合成与导出的像素契约；Adapter/Processor 待按此统一 |
| [渲染一致性](render-parity.md) | 部分实现 | 预览与导出两条光栅化路径的差异来源 |
| [HDR 管线契约](hdr-pipeline-contract.md) | 契约冻结 | 16-bit PNG 的读入、保留与降位规则；实现分批推进 |
| [PNG 兼容矩阵](png-compatibility-matrix.md) | 已实现 | 各类 PNG 变体的支持情况 |
| [APNG 动画编辑器](apng-animation-editor.md) | 已实现 | 帧、时间轴、对齐与导出 |
| [局部网格变形与 Agent 编辑](local-warp-and-agent-edit.md) | 部分实现 | 网格变形与候选结果确认流程 |
| [边缘精修与去色](edge-refine-decontaminate.md) | 已实现 | 精修笔刷、去色与遮罩回流 |

## Agent 与自动化

| 文档 | 状态 | 内容 |
| --- | --- | --- |
| [AI 插件与任务运行时](ai-plugin-architecture.md) | 目标规范 | 稳定边界与快变能力的划分 |
| [自动化边界](automation-boundary.md) | 已实现 | UI 与 MCP 两条入口的职责划分（`operation-matrix`） |
| [Gap 处理策略](gap-handling-policy.md) | 已实现 | 能力缺口如何暴露而不是静默兜底 |

## 兼容与迁移

| 文档 | 状态 | 内容 |
| --- | --- | --- |
| [旧文档导入](legacy-import.md) | 已实现 | 旧版 Canvas/Fabric JSON 的无损导入 |

## 阅读顺序建议

1. 先读 [总体架构](overview.md) 与 [Canonical Document Model](document-model.md)，理解「文档是事实、引擎是投影」。
2. 再看 [Engine Contract](engine.md) 与 [Plugin](plugin.md)，理解宿主能扩展什么、不能扩展什么。
3. 最后按需读像素与 Agent 相关章节。
