<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/ · 版本 v0.4.2-alpha · 源文件 docs/guide/index.md -->

# 概览

CanvasForge Editor 是一个**把图像编辑器当作库来交付**的包：文档模型、命令与撤销栈、插件运行时、可替换渲染引擎、React 工作区、Rust/WASM 图像处理器，以及一个 MCP 服务端。它不是一个"装好就能用的修图软件"，而是一组让你在自己的产品里组装编辑器的零件。

> [!NOTE]
> 本文档站由仓库内容在 CI 中生成，页面版本与 npm 包版本一致。API 参考从源码类型实时抽取，不手工维护。

## 设计取向

- **无头优先**：`@jkin8010/canvasforge-editor/core` 不 import DOM、不 import React。文档、补丁、命令、历史、选择集都能在 Node 里跑，MCP 服务端就架在这层之上。
- **引擎可替换**：渲染不是核心的一部分，`EditorEngine` 是一份显式契约，Leafer 只是当前随包提供的实现。
- **宿主拥有策略**：哪些工具进工具栏、哪些面板默认打开、AI Provider 接到哪里，都是宿主注入的插件与 registry 决定，库不替你做产品决策。
- **像素计算下沉**：滤镜、掩码、抠图、APNG 这类重活走 `@jkin8010/canvasforge-editor/processor`，接口按能力集（capability）协商，缺能力时不假装支持。

## 四个面

| 面 | 导入路径 | 职责 | 典型场景 |
| --- | --- | --- | --- |
| 核心 | `@jkin8010/canvasforge-editor/core` | 文档模型、补丁、命令、历史、插件注册表、选择集、资产 | 服务端批处理、测试夹具、自定义编辑器 |
| 引擎 | `@jkin8010/canvasforge-editor/engine` | `EditorEngine` 契约、引擎工厂、PhotoCraft 实现 | 换渲染器、给引擎写合同测试 |
| Leafer 适配 | `@jkin8010/canvasforge-editor/engine-leafer` | 基于 leafer-ui 的引擎实现 | 直接装配可用画布 |
| React 工作区 | `@jkin8010/canvasforge-editor/react` | `EditorWorkspace`、会话 Provider、布局、导出 | 在 React 产品里嵌入完整编辑器 |
| 图像处理器 | `@jkin8010/canvasforge-editor/processor` | 处理器客户端、栅格化输入、错误分类 | 掩码、滤镜、抠图、APNG |
| MCP 服务端 | `@jkin8010/canvasforge-editor/mcp` | Model Context Protocol 工具面与无头会话 | 让模型操作文档 |

## 版本与契约

- 包版本取自 `package.json`，本站每页右上角显示的就是构建时的版本。
- `EDITOR_CONTRACT_VERSION` 是**宿主与引擎之间的契约版本**，与包版本独立演进。宿主在启动时比对 `engine.contractVersion`，不一致就走降级路径，而不是等运行时炸在某个补丁上。

```ts
import { EDITOR_CONTRACT_VERSION } from '@jkin8010/canvasforge-editor'

const engine = engineFactory.create()
if (engine.contractVersion !== EDITOR_CONTRACT_VERSION) {
  console.warn('引擎契约不匹配', engine.contractVersion, EDITOR_CONTRACT_VERSION)
}
```

## 能力边界

诚实清单，避免落地时踩空：

- 渲染引擎需要浏览器环境（Canvas/DOM）。Node 侧只跑无头部分：文档、命令、项目序列化、MCP 会话。
- Rust/WASM 处理器**不随包发布二进制**。宿主自行构建 `experiments/rust-wasm-image-processor` 并把 `.wasm` / `.js` 作为静态资源托管，处理器客户端只负责装配与错误分类。
- 内置的 React 工具与面板是"可用的默认值"，不是产品定稿。改交互优先走插件覆盖，而不是改 `src/react`。
- 文档 schema 目前是 `schemaVersion: 1`，没有历史迁移器；跨版本读旧项目文件属于宿主责任。

## 写给 Coding Agent

文档站不只给人看。每页正文都同时以 Markdown 落盘，模型可以直接取原文，不用解析 HTML：

- `llms.txt`：全站目录，每行是「标题 + Markdown 地址 + 一句摘要」，先看它再决定抓哪几页。
- `llms-full.txt`：整站 Markdown 拼成一份，适合一次性喂进上下文。
- 单页原文：把页面地址末尾的 `/` 换成 `.md`，例如 `/guide/getting-started/` → `/guide/getting-started.md`。
- 页面顶部的「复制 Markdown」按钮，复制的是同一份原文，开头带一行出处注释（页面地址、构建版本、源文件路径）。

站点根地址之后直接拼文件名，例如 `https://jkin8010.github.io/canvasforge-editor/llms.txt`。这些文件由 CI 在每次构建时重新生成，和页面版本同源。

## 从这里开始

- 第一次接入：[`快速开始`](./getting-started.md)
- 想先看效果：`pnpm playground:dev`，或打开本站的 Playground
- 要理解模型：[`核心概念`](./concepts.md)
- 查具体符号：[`API 参考`](../api/index.md)
