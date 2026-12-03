<p align="center">
  <img src="docs/assets/logo.png" alt="CanvasForge Editor" width="140" height="140">
</p>

<h1 align="center">CanvasForge Editor</h1>

<p align="center"><code>@jkin8010/canvasforge-editor</code></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jkin8010/canvasforge-editor"><img alt="npm 版本" src="https://img.shields.io/npm/v/@jkin8010/canvasforge-editor?style=flat-square&color=22d3ee&logo=npm&logoColor=0b0c0f"></a>
  <a href="https://www.npmjs.com/package/@jkin8010/canvasforge-editor"><img alt="npm 月下载量" src="https://img.shields.io/npm/dm/@jkin8010/canvasforge-editor?style=flat-square&color=22d3ee&logo=npm&logoColor=0b0c0f"></a>
  <a href="https://www.npmjs.com/package/@jkin8010/canvasforge-editor"><img alt="npm 总下载量" src="https://img.shields.io/npm/dt/@jkin8010/canvasforge-editor?style=flat-square&color=f59e0b&logo=npm&logoColor=0b0c0f"></a>
  <a href="https://jkin8010.github.io/canvasforge-editor/"><img alt="在线文档" src="https://img.shields.io/badge/文档-在线-0b0c0f?style=flat-square"></a>
  <img alt="许可证" src="https://img.shields.io/badge/license-Apache--2.0-0b0c0f?style=flat-square">
  <img alt="node" src="https://img.shields.io/badge/node-%3E%3D20-0b0c0f?style=flat-square">
</p>

引擎无关、Headless 优先的图像编辑器内核：React 工作台 + Rust/WASM 像素管线。

`@jkin8010/canvasforge-editor` 把编辑状态放在一份可序列化的 canonical document 里，把渲染引擎挡在适配器边界之外，
对外暴露类型化契约——宿主（包括 AI Agent）可以在不接触引擎对象、不接触原始像素字节的前提下操作文档。

> English: [README.md](README.md)

文档站：**<https://jkin8010.github.io/canvasforge-editor/>** ·
[Playground](https://jkin8010.github.io/canvasforge-editor/playground/?runtime=wasm) ·
[API 参考](https://jkin8010.github.io/canvasforge-editor/api/)。
站点由仓库内容在 CI 中生成（见 `.github/workflows/docs.yml`），发布到 `gh-pages` 分支，因此每个发布版本都留下一份 `/v<version>/` 快照：
Pages 源选 *Deploy from a branch* 的 `gh-pages` / `(root)`，分支根部是最新站点，其余目录是历次发布的版本。

![Editor workspace example](docs/assets/editor-workspace-example.png)

上图是工作台界面示例，用于说明组件布局和工具栏形态，不代表性能基准或具体宿主产品集成。

## 它提供什么

- **Canonical document 是唯一事实来源。** `EditorDocument` 是持久化事实，渲染引擎只是它的投影。
- **引擎适配器。** Leafer 是默认交互引擎，是当前唯一维护的路径；引擎在 Editor Session 启动时选定。
- **React 工作台。** 布局、图层、属性、选区、停靠与主题以组件形式提供，而不是必须 fork 的整体。
- **Rust/WASM 处理器。** Mask 与边缘精修、纯色键、Guided Matting、去色以 WASM 运行，同一套算法后续可复用于浏览器之外。
- **类型化 Agent Bridge。** 带版本的 wire 契约、请求校验，以及只公布「当前文档状态真正支持的操作」的 Capability Registry。
- **动作只有一份定义。** 菜单、快捷键与宿主扩展读同一张 `ActionDescriptor` 表：禁用状态必须带理由，
  重复注册原子失败，宿主可用自己的 registry 换表或隐藏菜单栏。

## 安装

```bash
pnpm add @jkin8010/canvasforge-editor
```

运行要求：React 与 React DOM 由宿主提供（peer dependency，`>=18.3 <20`）；构建与工具链要求 Node.js 20+。

发布跟随 npm 的 `latest` dist-tag，所以上面的命令拿到的是最新构建，即使版本号仍带 `-alpha` 后缀。
需要可复现时请锁定精确版本：

```bash
pnpm add @jkin8010/canvasforge-editor@0.4.0-alpha
```

## 快速开始

```tsx
import { EditorWorkspace } from '@jkin8010/canvasforge-editor/react'
import '@jkin8010/canvasforge-editor/react/styles.css'
import { createLeaferEngine } from '@jkin8010/canvasforge-editor/engine-leafer'
import { createEmptyDocument } from '@jkin8010/canvasforge-editor/core'

const document = createEmptyDocument({
  id: 'document-1',
  name: 'Untitled-1',
  width: 1280,
  height: 720,
  background: '#ffffff',
})

export function App() {
  return <EditorWorkspace engine={createLeaferEngine()} document={document} />
}
```

也可以按固定 Git tag 或 commit 引入，不依赖任何私有 registry：

```bash
pnpm add github:jkin8010/canvasforge-editor#v0.4.0-alpha
```

## 包入口

| 入口 | 用途 |
| --- | --- |
| `@jkin8010/canvasforge-editor` | 根 barrel |
| `@jkin8010/canvasforge-editor/core` | Canonical document、命令、插件 Token |
| `@jkin8010/canvasforge-editor/engine` | Engine Contract 与共享 Contract Test Suite |
| `@jkin8010/canvasforge-editor/engine-leafer` | Leafer 适配器 |
| `@jkin8010/canvasforge-editor/react` | React 工作台与面板 |
| `@jkin8010/canvasforge-editor/react/plugins` | React 侧的 Host Plugin 入口 |
| `@jkin8010/canvasforge-editor/processor` | Rust/WASM Processor facade |
| `@jkin8010/canvasforge-editor/testing` | 测试替身与 fixture |
| `@jkin8010/canvasforge-editor/mcp` | MCP 服务端装配（配合 `bin/editor-mcp.mjs`） |

## 架构约束

1. `EditorDocument` 是持久化事实，引擎只是投影。
2. Core、React、Plugin 与 Host 不得访问原生引擎对象。
3. Persistence、Asset、AI Provider、Telemetry 与 Authentication 只能通过 Host Plugin 接入。
4. 异步结果必须携带其计算所基于的 source revision；过期结果不写回文档。
5. 结论要落到规范或 ADR 里，不能只留在草稿笔记中。

完整推理见 [架构文档](docs/04-editor-architecture/README.md) 与 [ADR](docs/adr/README.md)。

## MCP 服务端

本包可以作为一个标准 MCP 服务运行，让任意 MCP 客户端在**无浏览器**环境里打开、修改、保存工程。

```bash
pnpm build
node bin/editor-mcp.mjs --workspace ./my-project              # proposal（默认，只读 + 内存编辑）
node bin/editor-mcp.mjs --workspace ./my-project --mode direct # 允许写回工作区
```

客户端配置：

```json
{
  "mcpServers": {
    "canvasforge-editor": {
      "command": "node",
      "args": ["/absolute/path/to/canvasforge-editor/bin/editor-mcp.mjs", "--workspace", "/absolute/path/to/project"]
    }
  }
}
```

提供 6 个工具（打开 / 上下文 / 图层列表 / 新建图层 / 修改图层 / 保存），
所有写操作带 `expectedRevision` 校验；一切文件路径先过工作区守卫，
越界与符号链接逃逸都会被拒。详见 [docs/mcp.md](docs/mcp.md)。

## 开发

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm playground:dev
pnpm test:e2e
```

开发环境需要 Node.js 20.19+ 与 pnpm；重建 Rust/WASM 处理器另需 Rust 1.95+ 与 `wasm-bindgen-cli`
（版本与 `Cargo.lock` 中 `wasm-bindgen` 一致）。Rust/WASM 产物生成在
`experiments/rust-wasm-image-processor/generated/`（`pnpm wasm:build`）；处理器测试**直接 import** 这些产物，
所以在干净 checkout 上必须先 `pnpm wasm:build` 再 `pnpm test`（CI 与本仓库脚本都按这个顺序执行），
打包前同样必须存在。
公开边界由 `pnpm publiccheck` 校验，CI 会跑同一条命令。

## 文档

- [文档索引](docs/README.md)
- [架构](docs/04-editor-architecture/README.md)
- [交互模型](docs/03-interaction/README.md)
- [信息架构](docs/02-information-architecture/README.md)
- [ADR 索引](docs/adr/README.md)

文档站同时给 Agent 备了一份取料入口：每页正文都有同名 `.md`，[`llms.txt`](https://jkin8010.github.io/canvasforge-editor/llms.txt) 是全站索引，`llms-full.txt` 是整站拼成的一份。

## 贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
安全问题请走 [SECURITY.md](SECURITY.md)。

## 许可证

[Apache-2.0](LICENSE)。第三方组件与素材的来源与许可见 [NOTICE](NOTICE)。