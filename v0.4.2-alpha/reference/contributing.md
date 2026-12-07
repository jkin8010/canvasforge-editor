<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/reference/contributing/ · 版本 v0.4.2-alpha · 源文件 CONTRIBUTING.md -->

# 贡献指南

感谢你愿意改进 `@jkin8010/canvasforge-editor`。本文件说明本项目的协作方式与合入标准。

## 开发环境

```bash
pnpm install
pnpm typecheck
pnpm test
```

- Node.js 20.19+，pnpm 11。
- Rust/WASM 相关改动需要 `wasm32-unknown-unknown` 目标与 wasm-bindgen 工具链，
  产物位于 `experiments/rust-wasm-image-processor/generated/`。

## 提交前自检

合入前请至少跑通：

```bash
pnpm typecheck
pnpm test
pnpm build
```

涉及画布、选区、面板交互的改动，请补一条 Playground 或 Playwright 用例；
提交说明里写清复现步骤与验证方式。

## 提交信息

沿用英文 Conventional Commits：

```text
<type>(<scope>): <subject>

<body>
```

常用 type：`feat`、`fix`、`refactor`、`perf`、`test`、`docs`、`chore`。

## 分支与合入

- 从 `main` 切出短生命周期分支：`feat/<topic>`、`fix/<topic>`。
- 一个 PR 只做一件事；跨模块重构与功能混在一起会显著降低评审效率。
- PR 描述里写清：动机、改动范围、验证证据（命令与结果）、已知限制。

## 代码边界

合入评审会重点检查这些边界：

1. `EditorDocument` 必须是编辑事实来源，渲染引擎只能作为投影读取。
2. Core、React、Plugin、Host 不得绕过契约访问原生引擎对象。
3. 持久化、素材、AI、遥测、认证只能通过 Host Plugin 接入，不允许 Core 直接依赖外部服务。
4. 异步结果必须携带 source revision，过期结果不得写回。
5. 新增依赖需要在 PR 中说明体积与许可影响。

## 文档

- 面向使用者的行为变更 -> 更新 `README.md` 或对应 `docs/` 文档。
- 关键技术决策 -> 新增 ADR（`docs/adr/`），不要只写在 PR 描述里。
- 文档默认使用简体中文；代码标识符、公开 API、协议字段保持英文。
- 使用指南放 `docs/guide/`，API 参考不手写：`pnpm docs:api` 从 `package.json` 的 exports 入口用 TypeScript 编译器抽取类型声明生成。
- 本地预览文档站：`pnpm docs:dev`（构建 + 起静态服务，默认 <http://127.0.0.1:4174/>）；只重建用 `pnpm docs:build`，含 Playground 用 `pnpm docs:playground`。
- 站点由 `.github/workflows/docs.yml` 在 CI 生成并推送到 `gh-pages` 分支（`scripts/docs/publish-gh-pages.sh`）：分支根部替换为最新站点，历史 `/v<version>/` 快照原样保留，`versions.json` 由脚本重写供顶栏版本选择器使用。
- 仓库 Pages 设置需为 *Deploy from a branch* / `gh-pages` / `(root)`；改用 Pages artifact 会在每次发布时整份替换，旧版本快照随即消失。
- 发布版本（`release published` 或 tag `v*`）时 workflow 会带上 `DOCS_SNAPSHOT_VERSION`，构建阶段额外产出一份版本快照。
- 快照出问题时用 `gh workflow run docs.yml --ref main -f snapshot=0.4.1-alpha` 重出一份，不要移动已经发布的 tag：tag 指向的是那次发布真正构建的提交。

## 许可证

本项目使用 [Apache-2.0](LICENSE)。提交 PR 即表示你同意以同一许可证授权你的贡献。
