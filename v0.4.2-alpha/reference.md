<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/reference/ · 版本 v0.4.2-alpha · 源文件 docs/README.md -->

# 文档索引

本目录是编辑器实现与架构决策的公开文档集合。事实来源始终是代码、测试与 ADR；
目标规范在正文中单独标记，不与已实现行为混写。

在线阅读：<https://jkin8010.github.io/canvasforge-editor/>（使用指南、API 参考、架构与 ADR 在同一站点）。
站点由 `pnpm docs:build` 从本目录与源码类型声明生成，CI 推送到 `gh-pages` 分支（Pages 源为 *Deploy from a branch* / `gh-pages` / `(root)`）。
发布版本时同时产出一份 `/v<version>/` 快照，顶栏版本选择器列出所有可用版本。

- 使用指南与 API 参考：`docs/guide/`，以及 `pnpm docs:api` 从 package.json exports 抽取的 API 页
- Playground：`playground/`，构建后发布在站点 `/playground/` 子路径下

## 目录

| 目录 | 内容 | 性质 |
| --- | --- | --- |
| [02 信息架构](02-information-architecture/README.md) | Workspace、Document、Panel、Menu 的结构 | 设计意图，部分仍在演进 |
| [03 交互模型](03-interaction/README.md) | Selection、Transform、Brush、History 的行为定义 | 产品目标与当前基线 |
| [04 架构](04-editor-architecture/README.md) | 技术边界、契约、实现状态 | 代码与测试的事实 |
| [ADR](adr/README.md) | 已接受的关键技术决策 | 已接受决策 |

## 其他文档

- [路线图](../ROADMAP.md)：版本级计划与各版本完成情况
- [MCP 服务端](mcp.md)：无浏览器环境下的读写边界与工作区守卫
- [贡献指南](../CONTRIBUTING.md)
- [安全策略](../SECURITY.md)

## 推荐阅读路径

### 想先跑起来

1. [README](../README.md) 的安装与快速开始
2. [React Workspace](04-editor-architecture/react-workspace.md)
3. [Playground](../playground/) 源码

### 想理解架构

1. [总体架构](04-editor-architecture/overview.md)
2. [Canonical Document Model](04-editor-architecture/document-model.md)
3. [Engine Contract](04-editor-architecture/engine.md)
4. [Plugin](04-editor-architecture/plugin.md)
5. [ADR 索引](adr/README.md)

### 想接入宿主

1. [AI 插件与任务运行时](04-editor-architecture/ai-plugin-architecture.md)
2. [Mask、像素与导出契约](04-editor-architecture/image-composition-contract.md)
3. [自动化边界](04-editor-architecture/automation-boundary.md)

## 文档约定

- **事实来源优先级**：代码与测试 > ADR > 架构文档 > 讨论稿。
- 每篇文档开头的「状态 / 最后验证 / 事实来源」三行必须真实；改了实现就回来改状态。
- 目标规范与已实现行为分开写，不把「打算做」写成「已经做」。
- 链接必须指向本仓库内存在的文件；悬空链接视为边界缺陷。
