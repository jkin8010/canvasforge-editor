<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/getting-started/ · 版本 v0.4.2-alpha · 源文件 docs/guide/getting-started.md -->

# 快速开始

## 环境要求

| 项 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | >= 20 | 仓库 `engines` 字段约束 |
| pnpm | 11.x | 仓库使用 `pnpm@11.5.2`；npm/yarn 能装包，但跑不了本仓库脚本 |
| React | 19.x | `react` / `react-dom` 是 peer 依赖，只在使用 `/react` 面时需要 |
| 浏览器 | 支持 WebAssembly 与 Canvas 2D | Playground 与 Leafer 引擎的实际运行环境 |

## 安装

```bash
pnpm add @jkin8010/canvasforge-editor react react-dom
```

如果只做无头处理（文档、批处理、MCP），不需要 React：

```bash
pnpm add @jkin8010/canvasforge-editor
```

## 最小可运行工作区

一个能拖图、能画、能导出 PNG 的编辑器，装配代码只有这些：

```tsx
import { createRoot } from 'react-dom/client'
import { createEmptyDocument } from '@jkin8010/canvasforge-editor/core'
import { createLeaferEngine } from '@jkin8010/canvasforge-editor/engine-leafer'
import { EditorWorkspace } from '@jkin8010/canvasforge-editor/react'
import '@jkin8010/canvasforge-editor/react/styles.css'

// 引擎工厂是稳定引用：每次 render 新建一个会让画布反复卸载重建。
const engineFactory = createLeaferEngine()

const doc = createEmptyDocument({
  id: 'doc-1',
  name: '未命名',
  width: 1280,
  height: 800,
  background: '#ffffff',
})

createRoot(document.getElementById('root')!).render(
  <EditorWorkspace engineFactory={engineFactory} document={doc} />,
)
```

三件事就位就能跑：`engineFactory`（谁来画）、`document`（画什么）、样式表（面板与画布的布局）。工具栏、图层面板、属性面板由内置插件默认注册，见 [`React 工作区`](./react-workspace.md)。

> [!WARNING]
> `document` prop 是**初始文档**。运行时状态由工作区内部会话持有并通过 `onDocumentChange` 之类的回调外传；不要在每次 render 时新建文档对象，否则等价于每次渲染重置画布。

## 无头闭环：不用 React 也能改文档

核心层只认补丁（patch），不认具体图层结构。下面是一个最小的宿主实现——一个内存文档加一个补丁应用器：

```ts
import { createEmptyDocument, type DocumentPatch, type EditorDocument } from '@jkin8010/canvasforge-editor/core'

let doc: EditorDocument = createEmptyDocument({
  id: 'doc-1',
  name: '批处理',
  width: 1024,
  height: 1024,
  background: '#ffffff',
})

function applyPatch(target: EditorDocument, patch: DocumentPatch): EditorDocument {
  const next = structuredClone(target)
  const path = patch.path
  const last = path[path.length - 1]!
  const parent = path.slice(0, -1).reduce<Record<string, unknown>>((node, segment) => {
    return node[segment as string] as Record<string, unknown>
  }, next as unknown as Record<string, unknown>)

  if (patch.op === 'remove') delete parent[last as string]
  else parent[last as string] = patch.value as never

  return next
}

const patches: DocumentPatch[] = [{ op: 'replace', path: ['canvas', 'width'], value: 1920 }]
for (const patch of patches) doc = applyPatch(doc, patch)

console.log(doc.canvas.width) // 1920
```

真实项目里补丁来自命令（`Command.execute`）而不是手写，命令与历史的关系见 [`核心概念`](./concepts.md)。

## 跑本仓库的 Playground

```bash
pnpm install
pnpm wasm:build      # 第一次需要：编译 Rust/WASM 处理器（依赖 cargo 与 wasm-bindgen-cli）
pnpm playground:dev  # http://127.0.0.1:4088
```

Playground 是**唯一**被保证"所有能力都能手动验证"的地方：

| 入口 | 用途 |
| --- | --- |
| `/` | 默认：Leafer 画布 + 内置工具 + 实验室面板 |
| `/?runtime=wasm` | 挂载 Rust/WASM 处理器，掩码与滤镜走真实 WASM 路径 |
| `/?ai=off` | 不注册 AI 抠图 Mock Provider，验证无 Provider 时的降级 |
| `/?engine=fabric` | 不再识别。Fabric 适配器已移除 |

WASM 产物由 `playground/vite.config.ts` 的 `publicDir` 直接服务，源码在 `experiments/rust-wasm-image-processor`。首次 `pnpm playground:dev` 时守卫脚本会检查产物新鲜度，缺 cargo 只告警、不失败。

## 提交前自检

```bash
pnpm publiccheck   # 公开边界扫描：内部品牌词、绝对家目录路径、密钥形态
pnpm typecheck
pnpm test
pnpm build
```

`publiccheck` 是 **fail closed** 的：它扫 `git ls-files` 的全部内容，命中任何一条规则就整体失败。写文档时不要贴本机绝对路径。

## 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 画布空白，控制台提示引擎未挂载 | `engineFactory` 每次 render 重新创建 | 提到模块作用域或用 `useRef` 固定 |
| 处理器报 `processor-unavailable` | WASM 产物没托管或 `initialize()` 未成功 | 检查静态资源路径与 MIME，必要时先降级为纯引擎路径 |
| 面板布局每次刷新都重置 | `layoutStorage` 实例身份不稳定 | 用 `useMemo` 或模块级常量持有 storage |
| 打包后 `.wasm` 404 | 资源用了根绝对路径，部署在子路径 | 用 `new URL('file.wasm', document.baseURI)` 解析 |
| 类型报错 `Cannot find module .../react/styles.css` | 缺样式声明 | 在 `vite-env.d.ts` 里确认 `vite/client` 类型已引入 |
