<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/overview/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/overview.md -->

# Editor 总体架构

- 状态：部分实现
- 最后代码核对：2026-12-02（非重新执行全部测试）
- 事实来源：`src/`、`tests/` 与 ADR
- 关联：[文档模型](document-model.md)、[Engine Contract](engine.md)、[插件](plugin.md)、[React 工作区](react-workspace.md)

## 目标

CanvasForge Editor 面向 PNG 抠图编辑和对象贴图，可嵌入多个 React 产品，核心不绑定宿主 API 或 Fabric 持久化格式。AI 服务通过插件接入，Rust 提供正式 PNG/APNG 编解码和 .mopng 容器读写。目标与依赖以本目录的架构文档和 ADR 为准。

当前分支已有 Core、Fabric/Leafer、旧文档导入、React 多文档工作区和 Mask/Channels/Brush/Matting 基线；Playground 默认 Leafer。完整产品流程及 Rust 权威文件链路仍需端到端验收，不沿用早期暂停开发安排。

## 依赖方向

```text
宿主集成插件 ─────────────► Service Registry
      │                            │
      ▼                            ▼
React Workspace ──────────► Plugin Registry
      │                            │
      ▼                            ▼
用户交互 ────────────────► Command 与 History
                                   │
                                   ▼
                         Canonical Document
                                   │
                                   ▼
                           Engine Contract
                                   │
                                   ▼
                      启动时选择的 Engine Adapter
```

依赖只允许向下。Core 不得导入 React、Fabric、Next.js、宿主服务或产品 Store。

这条规则有机器守卫：`tests/meta/layering.test.ts` 会扫描 `src/core`、`src/engine`、`src/processor`
的 import 说明符，任何跨层反向引用（core→engine/processor/react/i18n/mcp、engine→react/i18n/mcp、
processor→react/i18n/mcp）都会让测试失败。同一份 `tsconfig.json` 的 `include` 也覆盖 `playground/**`：
演示工程不是「随便写写」的旁支，它必须和 `src/` 走同一套严格模式，否则运行期才炸的契约漂移
（`writer.discard()` vs `abort()`、不存在的 `streamed.notices`）会一直藏到人工点开为止。
2026-12-02 依据这两条清掉了三处既有分层违规与 29 处 playground 类型漂移：

- `DocumentPatch` 形状从 `src/engine/types.ts` 下沉到 `src/core/document/patch.ts`（`engine/types.ts`
  仅再导出）；否则 command / history / transaction 全都在反向依赖 engine；
- 蒙版投影数学 `src/core/layers/mask-projection.ts` 与裁剪蒙版语义 `src/core/layers/clipping.ts`
  从 `src/react/**` 下沉到 core（`react` 侧保留同名再导出文件），断开 `engine ↔ react` 的模块环；
- `Png16Image` 形状下沉到 `src/core/color/png16-types.ts`，降位深不再从 processor 取类型。

同一个文件还守另一条规矩：`barrel hygiene` 组禁止 `src/{core,engine,processor}` 的成员 import 本层
`index` 桶（例如 `src/core/layers/clipping.ts` 写 `from '../index.js'`）。桶反向依赖自己的成员会造出
模块环，也让 tree-shaking 失效；成员之间一律对具体模块说话。

`i18n` 是唯一横跨表现层与无头场景的层：`src/i18n/index.ts` 仍带 React `I18nProvider`，而
`src/i18n/headless.ts`（包内 `./i18n` 子路径）只导出 `createI18n`、类型与语言包，供 CLI、MCP 与
SSR 侧在不起 React 的前提下取文案。

## 核心规则

1. `EditorDocument` 是持久化事实来源，渲染引擎只是投影。
2. React、工具、Command 和插件不得访问原生 Fabric 对象。
3. UI、快捷键和未来 Agent 应通过一致的 Action/Command 边界表达操作。
4. 持久化文档变更必须可验证、可撤销并可回放。
5. 插件通过公开 Registry 和 Service Token 扩展系统。
6. 认证、API、上传、持久化、AI 和遥测只能由宿主插件提供。
7. 公共消费者只能使用声明的 package exports。
8. Engine 在会话启动时选择，不支持运行时热切换。

## 状态所有权

| 状态 | 示例 | 生命周期 |
| --- | --- | --- |
| Document | Canvas、Layer、Asset、Guide | 项目持久化与 History |
| Session | Selection、Active Tool、Viewport | 编辑会话 |
| Layout | Dock 尺寸、折叠状态、Panel 分配 | 用户本地偏好 |
| Task | 上传、AI、导出进度 | 独立任务状态 |
| Host | 用户、权限、路由、Token | 宿主应用 |

系统不会用一个 Store 同时拥有这五类状态。

## 当前实现边界

### 已实现

- Canonical Document 与 patch 投影
- Service Registry 与 Core/React Plugin 生命周期
- Engine Contract、共享契约测试和 Fabric.js 7 Adapter
- 旧 legacy canvas/Fabric JSON 导入
- CommandManager、Undo/Redo 和快捷键
- React 多文档管理/切换基础、Dock、布局持久化和主题变量
- Selection、Move、Text、Shape、Layers、Properties
- Mask/Channels/Brush 与部分 Rust/WASM Processor，参见代码
- History 合并窗口（`mergeKey`）与 History Panel：完整时间线、任意一步跳转、合并徽标
- Application Menu 与统一 Action Registry：五个菜单共享一份动作描述（0.3.0）

### 尚未完成

- 裁切、Mosaic 及其他产品流程
- Command Palette，以及由 `ActionDescriptor.shortcut` 派生的快捷键分发
- Mask/贴图独立子 History、文档级导出、异步任务一致性
- Typing/Brush Stroke 的合并仍需按手势验收
- 产品持久化、Asset、AI、Telemetry 插件

详细目标见 [插件](ai-plugin-architecture.md)、[分层 History](scoped-history.md)、[Rust 复用](rust-wasm-reuse-architecture.md)。

## 产品规范与技术事实

本目录只描述技术边界。用户应如何理解 Workspace、Document、Panel 与 Menu，由[信息架构](../02-information-architecture/README.md)定义；Selection、Transform、Brush 与 History 的可见行为由[交互规范](../03-interaction/README.md)定义。
