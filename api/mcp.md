<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/mcp/ · 版本 v0.4.0-alpha · 源文件 由 src 的公开导出类型生成 -->

# MCP 服务端

> Model Context Protocol 服务端装配与无头会话。

- 导入路径：`@jkin8010/canvasforge-editor/mcp`
- 源码入口：`src/mcp/index.ts`
- 导出符号：18 个，来自 4 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（1）

### `createEditorMcpServer`

```ts
function createEditorMcpServer(options: EditorMcpServerOptions = {}): EditorMcpServerHandle
```

来源：`src/mcp/server.ts:47`

## 类（1）

### `HeadlessEditorSession`

```ts
export class HeadlessEditorSession {
  private doc: EditorDocument
  private readonly past: EditorDocument[] = []
  private readonly future: EditorDocument[] = []
  private rev: number
  private readonly historyLimit: number

  private constructor(doc: EditorDocument, revision: number, historyLimit: number) {
    this.doc = doc
    this.rev = revision
    this.historyLimit = Math.max(1, Math.floor(historyLimit))
  }

  static async open(options: HeadlessSessionOpenOptions = {}): Promise<HeadlessEditorSession> {
    const limit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT
    if (options.manifest) {
      const doc = await readProjectDocument(options.manifest)
      return new HeadlessEditorSession(doc, 0, limit)
    }
    const doc = createEmptyDocument({
      id: 'headless-' + String(Date.now()),
      name: 'Headless',
      width: options.width ?? 512,
      height: options.height ?? 512,
      background: options.background ?? '#ffffff',
    })
    return new HeadlessEditorSession(doc, 0, limit)
  }

  get document(): EditorDocument {
    return this.doc
  }

  get revision(): number {

```

来源：`src/mcp/session.ts:38`

## 常量与实例（3）

### `JOB_NOT_FOUND`

```ts
const JOB_NOT_FOUND: "JOB_NOT_FOUND"
```

提案 / 任务 id 不存在，或已被清理。

来源：`src/mcp/providers.ts:18`

### `PROVIDER_FAILED`

```ts
const PROVIDER_FAILED: "PROVIDER_FAILED"
```

provider 执行失败（抛错、超时、返回非法结构）。

来源：`src/mcp/providers.ts:16`

### `PROVIDER_UNAVAILABLE`

```ts
const PROVIDER_UNAVAILABLE: "PROVIDER_UNAVAILABLE"
```

provider 未注入或不可用。

来源：`src/mcp/providers.ts:14`

## 类型别名（13）

### `ApplyResult`

```ts
export interface ApplyResult {
  readonly revision: number
  readonly changed: boolean
}
```

来源：`src/mcp/session.ts:31`

### `CutoutInput`

```ts
export interface CutoutInput {
  readonly documentId: string
  readonly documentRevision: number
  readonly canvas: ProviderCanvas
  readonly layerIds: readonly string[]
  
  readonly targetLayerId?: string
  
  readonly instruction?: string
}
```

抠图请求：目标是"从哪些图层里取出主体"，由 provider 自己决定像素算法。

来源：`src/mcp/providers.ts:32`

### `CutoutResult`

```ts
export type CutoutResult = ProviderProposal
```

来源：`src/mcp/providers.ts:66`

### `EditorImageProvider`

```ts
export interface EditorImageProvider {
  cutout(input: CutoutInput): Promise<CutoutResult>
  maskRefine(input: MaskRefineInput): Promise<MaskRefineResult>
}
```

图像能力 provider。宿主按需注入，缺省时相关工具返回 PROVIDER_UNAVAILABLE。

来源：`src/mcp/providers.ts:70`

### `EditorMcpMode`

```ts
export type EditorMcpMode = 'proposal' | 'direct'
```

默认 proposal：只提案、不落盘；direct：额外允许 save 写工作区内的文件。

来源：`src/mcp/types.ts:13`

### `EditorMcpServerHandle`

```ts
export interface EditorMcpServerHandle {
  readonly server: McpServer
  readonly state: EditorToolState
  readonly mode: EditorMcpMode
}
```

来源：`src/mcp/server.ts:41`

### `EditorMcpServerOptions`

```ts
export interface EditorMcpServerOptions {
  readonly name?: string
  readonly version?: string
  
  readonly workspace?: string
  
  readonly mode?: EditorMcpMode
  
  readonly provider?: EditorImageProvider
}
```

来源：`src/mcp/server.ts:30`

### `EditorToolState`

```ts
export interface EditorToolState {
  session: HeadlessEditorSession | null
  guard: WorkspaceGuard | null
  mode: EditorMcpMode
  
  provider: EditorImageProvider | null
}
```

来源：`src/mcp/types.ts:15`

### `HeadlessSessionOpenOptions`

```ts
export interface HeadlessSessionOpenOptions {
  readonly width?: number
  readonly height?: number
  readonly background?: string
  readonly manifest?: string
  readonly historyLimit?: number
}
```

来源：`src/mcp/session.ts:23`

### `MaskRefineInput`

```ts
export interface MaskRefineInput {
  readonly documentId: string
  readonly documentRevision: number
  readonly canvas: ProviderCanvas
  
  readonly layerId: string
  
  readonly maskRef?: string
  readonly instruction?: string
}
```

蒙版细化请求：对已有蒙版做边缘修正。

来源：`src/mcp/providers.ts:44`

### `MaskRefineResult`

```ts
export type MaskRefineResult = ProviderProposal
```

来源：`src/mcp/providers.ts:67`

### `ProviderErrorCode`

```ts
export type ProviderErrorCode =
  | typeof PROVIDER_UNAVAILABLE
  | typeof PROVIDER_FAILED
  | typeof JOB_NOT_FOUND
```

来源：`src/mcp/providers.ts:20`

### `ProviderProposal`

```ts
export interface ProviderProposal {
  readonly proposalId: string
  
  readonly previewAssetRef?: string
  
  readonly summary: string
  
  readonly patches?: readonly DocumentPatch[]
}
```

提案：provider 的产出，不是对文档的直接修改。

来源：`src/mcp/providers.ts:56`
