<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/react/ · 版本 v0.4.2-alpha · 源文件 由 src 的公开导出类型生成 -->

# React 工作区

> EditorWorkspace 组件、会话 Provider、布局持久化与导出能力。

- 导入路径：`@jkin8010/canvasforge-editor/react`
- 源码入口：`src/react/index.ts`
- 导出符号：187 个，来自 48 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（70）

### `applyUnpackedProject`

```ts
function applyUnpackedProject(result: CanvasforgeUnpackSuccess): ApplyUnpackedProjectResult
```

来源：`src/react/project/project-document.ts:374`

### `areFontsInjected`

```ts
function areFontsInjected(): boolean
```

字体是否已在当前文档中被加载过（用于面板提示）。

来源：`src/react/fonts/font-loader.ts:130`

### `buildPackRequest`

```ts
function buildPackRequest(document: EditorDocument, extras: ProjectExtras | undefined, previewBytes: Uint8Array | undefined, now: Date = new Date()): BuildPackRequestResult
```

文档 → PackRequest（纯函数；preview 字节由调用方用 Rust 编码路径生成）。

来源：`src/react/project/project-document.ts:191`

### `checkLayerEntry`

```ts
function checkLayerEntry(context: EditorContextValue, layerId: string): LayerEntryFailure | undefined
```

目标图层是否满足逐像素重算的前置条件。

与 createWarpEntry / createTextureEntry 的前置检查同源：锁定图层、SVG 源、
缺尺寸的资产都必须在入口处拒绝——否则草稿能开、却永远应用不了。

来源：`src/react/actions/layer-entry.ts:50`

### `collectMenuActionIds`

```ts
function collectMenuActionIds(menus: readonly ApplicationMenu[] = APPLICATION_MENUS): readonly string[]
```

菜单引用到的全部 action ID（按出现顺序，含重复）。

来源：`src/react/workspace/menu-model.ts:78`

### `createActionRegistry`

```ts
function createActionRegistry(actions: readonly ActionDescriptor[] = []): ActionRegistry
```

来源：`src/react/actions/registry.ts:120`

### `createAdjustmentsPanelPlugin`

```ts
function createAdjustmentsPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:80`

### `createApngPanelPlugin`

```ts
function createApngPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/apng-panel.tsx:630`

### `createBuiltinActions`

```ts
function createBuiltinActions(): readonly ActionDescriptor[]
```

内置动作集。

只包已经存在的编辑器能力：这里不允许「为了菜单好看」新增半成品命令。
每个动作都直连 EditorContextValue 上的方法，菜单因此不可能与画布/面板行为分叉。

失败一律抛错（onActionError 会拿到），不做「点了没反应」的静默 no-op。

来源：`src/react/actions/builtin.ts:116`

### `createDefaultWorkspaceLayout`

```ts
function createDefaultWorkspaceLayout(): WorkspaceLayout
```

来源：`src/react/layout/workspace-layout.ts:13`

### `createFillToolPlugin`

```ts
function createFillToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/fill-tool.tsx:77`

### `createHistoryPanelPlugin`

```ts
function createHistoryPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/history-panel.tsx:169`

### `createImageMetadataPanelPlugin`

```ts
function createImageMetadataPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:440`

### `createLayersPanelPlugin`

```ts
function createLayersPanelPlugin(options: { readonly menu?: LayerActionsMenuConfig } = {}): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1830`

### `createMagicBrushToolPlugin`

```ts
function createMagicBrushToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:245`

### `createMaskBrushToolPlugin`

```ts
function createMaskBrushToolPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:104`

### `createMasksPanelPlugin`

```ts
function createMasksPanelPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1066`

### `createMoveToolPlugin`

```ts
function createMoveToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/move-tool.tsx:55`

### `createPenToolPlugin`

```ts
function createPenToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/pen-tool.tsx:149`

### `createPointerToolPlugin`

```ts
function createPointerToolPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:52`

### `createPropertiesPanelPlugin`

```ts
function createPropertiesPanelPlugin(): import('../types.js').ReactEditorPlugin
```

来源：`src/react/plugins/builtin/properties-panel.tsx:507`

### `createSelectionToolPlugin`

```ts
function createSelectionToolPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/selection-tool.tsx:29`

### `createShapeToolsPlugin`

```ts
function createShapeToolsPlugin(): ReactEditorPlugin
```

来源：`src/react/plugins/builtin/shape-tools.tsx:87`

### `describeExportError`

```ts
function describeExportError(kind: ExportDocumentErrorKind, detail?: string): string
```

导出失败时给用户看的文案。

错误码由导出 API 产出，文案跟码放在一起——分开维护时，新增一个错误码很容易
只在编辑器里加、宿主却停留在"导出失败，请重试"。

来源：`src/react/export/export-options.ts:111`

### `detectShortcutPlatform`

```ts
function detectShortcutPlatform(): ShortcutPlatform
```

平台探测：只在浏览器里判断，SSR/Node 下按非 mac 处理（文本仍可渲染）。

只读 navigator.userAgent：navigator.platform 已废弃且被 UA 精简后价值更低。
SSR 场景不要依赖本函数——服务端与浏览器可能给出不同答案，导致水合文本不一致；
那类调用方应显式传 platform。

来源：`src/react/actions/shortcut.ts:28`

### `EditorProvider`

```ts
function EditorProvider({
  engineFactory,
  document,
  processor,
  initialSelection = [],
  keyboardScopeId,
  jobScopeId,
  pluginHost,
  onDocumentChange,
  onApplyPatchesReady,
  warpCandidateProvider,
  onRequestNewDocument,
  actionRegistry,
  onActionError,
  children,
}: EditorProviderProps): ReactNode
```

来源：`src/react/editor/editor-provider.tsx:179`

### `EditorSessionProvider`

```ts
function EditorSessionProvider({
  engineFactory,
  document,
  onDiagnostic,
  children,
}: EditorSessionProviderProps): React.ReactNode
```

来源：`src/react/session/editor-session-provider.tsx:13`

### `EditorWorkspace`

```ts
function EditorWorkspace({
  engineFactory,
  document,
  plugins,
  builtinPluginOptions,
  showExportControls,
  showMenuBar,
  actionRegistry,
  onActionError,
  layoutStorage,
  className,
  theme,
  onDiagnostic,
  documents,
  activeDocumentId,
  onActiveDocumentChange,
  processor,
  initialSelection,
  locale,
  i18n,
  onLocaleChange,
  onEngineReady,
  onActiveToolChange,
  onDocumentChange,
  onApplyPatchesReady,
  warpCandidateProvider,
  onRequestNewDocument,
  onRequestCloseDocument,
  hiddenPanelIds,
}: EditorWorkspaceProps): React.ReactNode
```

来源：`src/react/workspace/editor-workspace.tsx:231`

### `exportAnimatedPng`

```ts
function exportAnimatedPng(input: AnimatedPngInput): Promise<AnimatedPngResult | undefined>
```

文档级 APNG 导出：存在可见 APNG 图层时逐帧原生渲染，再交给 Rust APNG 编码器。
返回 undefined 表示没有 APNG 内容，调用方应回退单帧 PNG。

来源：`src/react/export/apng-document-export.ts:205`

### `exportAnimatedWebp`

```ts
function exportAnimatedWebp(input: AnimatedPngInput): Promise<AnimatedWebpResult | undefined>
```

文档含 APNG 图层且目标为 WebP 时，导出动画 WebP。

来源：`src/react/export/animated-webp.ts:130`

### `exportDocument`

```ts
function exportDocument(input: ExportDocumentInput): Promise<ExportDocumentResult>
```

来源：`src/react/export/export-document.ts:250`

### `exportDocumentFileName`

```ts
function exportDocumentFileName(input: ExportDocumentFileNameInput): string
```

下载文件名：`<name 或 id>.png`（去掉路径分隔符等不安全字符）。

来源：`src/react/export/export-document.ts:225`

### `exportExtensionFor`

```ts
function exportExtensionFor(format: ExportFormat): string
```

格式 → 文件扩展名（不含点）。

来源：`src/react/export/export-options.ts:59`

### `exportQualityFor`

```ts
function exportQualityFor(format: ExportFormat, quality: ExportQuality): number | undefined
```

档位对应的质量数值；无损格式（PNG）返回 undefined，避免传无意义的参数。

来源：`src/react/export/export-options.ts:54`

### `findFont`

```ts
function findFont(family: string): FontDefinition | undefined
```

按 family 查字体定义；未收录返回 undefined。

来源：`src/react/fonts/font-catalog.ts:80`

### `findShortcutAction`

```ts
function findShortcutAction(actions: readonly ActionDescriptor[], event: ShortcutEvent, platform: ShortcutPlatform, isEnabled?: (action: ActionDescriptor) => boolean): ActionDescriptor | undefined
```

按注册顺序找出第一条「键位命中且当前可用」的动作。

注册顺序即优先级：内置动作先注册，Host 追加的动作排在后面，
所以同一个组合键冲突时是「现有行为不被新动作悄悄改掉」而不是相反。

为什么把门禁交给这里而不是命中之后：禁用的动作如果先命中就 return，
它会永久遮住后面那条同键位、且确实可用的动作——按键变成什么都不做，
正是这次重构要消灭的分叉。传 `isEnabled` 后由分发器给出「这一条现在能不能跑」，
查找会跳过不能跑的候选，命中即保证可运行。

`isEnabled` 缺省视为全部可用（只问「这个键属于谁」）；菜单栏的渲染与测试走这条路。

来源：`src/react/actions/dispatch.ts:19`

### `fontFileName`

```ts
function fontFileName(family: string, weight: number): string
```

字体文件名：与 scripts/fetch-fonts.mjs 产出的 manifest 一一对应。

命名规则必须与拉取脚本一致，否则客户端会加载到不存在的文件而静默回退 CDN——
那就等于没有统一字体。

来源：`src/react/fonts/font-catalog.ts:20`

### `fontFiles`

```ts
function fontFiles(font: FontDefinition): readonly string[]
```

某个字体族需要加载的全部文件（每个字重一个 ttf）。

来源：`src/react/fonts/font-catalog.ts:90`

### `formatAriaShortcut`

```ts
function formatAriaShortcut(shortcut: ActionShortcut, platform: ShortcutPlatform): string
```

同一条快捷键的 ARIA 写法，用于 `aria-keyshortcuts`。

AT 只认 KeyEvent 的键名（`Meta` / `Control` / `Shift` / `Alt` + `Z`），不认菜单上显示的
`⇧⌘Z`。两种写法必须来自同一份描述符，否则读屏用户听到的键和画面上写的会分叉。

来源：`src/react/actions/shortcut.ts:170`

### `formatShortcut`

```ts
function formatShortcut(shortcut: ActionShortcut, platform: ShortcutPlatform): string
```

把快捷键描述格式化成菜单右侧的提示文本。

macOS 用符号（⇧⌘Z），其他平台用加号（Ctrl+Shift+Z）：两边的肌肉记忆不同，
用同一种写法会让其中一边的用户读错。

来源：`src/react/actions/shortcut.ts:73`

### `getDefaultActionRegistry`

```ts
function getDefaultActionRegistry(): ActionRegistry
```

内置动作的缺省注册表——就是 `builtinActionRegistry` 本身，不另建实例。

早先这里自己 create 了一份：结果是进程里同时存在两份「内置动作」，
Host 按旧文档往 `builtinActionRegistry` 追加的动作，两个分发器（菜单栏、EditorProvider）
都看不见——正是「菜单里有、快捷键按不动」那条分叉换了个位置长回来。

注意这是**可变**注册表（register / unregister 会生效）。Host 想追加动作应当注入
自己的注册表（`<EditorWorkspace actionRegistry>` → `<EditorProvider actionRegistry>`），
不要改这份共享实例：改动会泄漏到同进程的每个工作台（包括 Mask 弹窗里嵌套的那个），
并在 StrictMode / HMR 重跑 effect 时撞上重复 ID 抛错。

来源：`src/react/actions/default-registry.ts:16`

### `getFontBasePath`

```ts
function getFontBasePath(): string
```

来源：`src/react/fonts/font-loader.ts:49`

### `isActionChecked`

```ts
function isActionChecked(action: ActionDescriptor, context: EditorContextValue): boolean
```

来源：`src/react/actions/registry.ts:129`

### `isActionEnabled`

```ts
function isActionEnabled(action: ActionDescriptor, context: EditorContextValue): boolean
```

缺省视为可用：只有显式声明 isEnabled 的动作才可能禁用。

来源：`src/react/actions/registry.ts:125`

### `isCanvasPayload`

```ts
function isCanvasPayload(value: unknown): value is CanvasPayload
```

判断取回的数据是否已经是新版画布封装。

来源：`src/react/project/canvas-payload.ts:28`

### `isExportQualityEffective`

```ts
function isExportQualityEffective(format: ExportFormat): boolean
```

当前格式下压缩档位是否真的有效。面板据此置灰，而不是给一个不起作用的旋钮。

来源：`src/react/export/export-options.ts:49`

### `listFontsForUi`

```ts
function listFontsForUi(): readonly FontDefinition[]
```

面板展示用：先系统字体，再中文，再拉丁。

来源：`src/react/fonts/font-catalog.ts:85`

### `loadFonts`

```ts
function loadFonts(options: FontLoaderOptions = {}): readonly string[]
```

注入字体样式表。返回被注入（或已存在）的 URL 列表。

幂等：同一 URL 只注入一次；已注入过的调用直接返回。

来源：`src/react/fonts/font-loader.ts:76`

### `loadLocalFonts`

```ts
function loadLocalFonts(basePath = fontBasePath): Promise<readonly string[]>
```

用 FontFace 加载**自托管**字体文件。

这是客户端与 Rust 导出字形一致的唯一途径：两边吃的必须是同一批 ttf 字节。
文件缺失时静默跳过（返回未加载的 family 列表），由调用方决定是否回退 CDN。

来源：`src/react/fonts/font-loader.ts:98`

### `matchesActionShortcut`

```ts
function matchesActionShortcut(action: Pick<ActionDescriptor, 'shortcut' | 'aliases'>, event: ShortcutEvent, platform: ShortcutPlatform): boolean
```

键盘事件是否命中这条动作的任一键位（主键位 + 备用键位）。

单列出来是因为分发器（菜单栏、EditorProvider）都要用同一个判定：
谁自己写一份「有没有 shortcut」的判断，备用键位就会在另一条路径上失效。

来源：`src/react/actions/shortcut.ts:134`

### `matchesShortcut`

```ts
function matchesShortcut(shortcut: ActionShortcut, event: ShortcutEvent, platform: ShortcutPlatform): boolean
```

键盘事件是否命中这条快捷键。

匹配规则必须与 formatShortcut 的渲染一致，否则「菜单上写着 ⌘Z、按下去没反应」。
- mod 在 mac 上是 ⌘(metaKey)，其他平台是 Ctrl(ctrlKey)；对面平台的那个键不算命中，
  这样 Ctrl+Z 与 Cmd+Z 不会在同一个平台重复触发同一条动作。
- 单字符按键不分大小写（Shift+z 的 event.key 是 'Z'），命名键（Enter/ArrowDown）逐字比较。
- 描述符没有 shift/alt 时，事件也不能带这两个修饰键：否则 ⌘⇧Z（重做）会先命中 ⌘Z（撤销）。

来源：`src/react/actions/shortcut.ts:100`

### `MenuBar`

```ts
function MenuBar({
  registry: injectedRegistry,
  platform,
  onActionError,
  className,
}: MenuBarProps): React.ReactNode
```

顶部 Application Menu。

与画布、参数栏共用同一个 EditorContext：菜单里点「撤销」和按快捷键走到的是同一个方法，
因此不存在"菜单里能撤、快捷键撤不动"这类分叉。

键盘模型按 WAI-ARIA menubar 惯例：左右在顶层菜单间移动，回车/空格/下箭头展开，
展开后上下移动、Esc 收起并把焦点还给菜单按钮。

来源：`src/react/workspace/menu-bar.tsx:53`

### `muxAnimatedWebp`

```ts
function muxAnimatedWebp(frames: readonly { webp: Uint8Array; durationMs: number }[], width: number, height: number, loopCount = 0): Uint8Array
```

把逐帧 WebP（Squoosh 无损编码）封装成动画 WebP 容器。

结构与 libwebp mux 一致：RIFF/WEBP → VP8X(animation+alpha) → ANIM → N × ANMF。
不依赖原生 webpmux，浏览器/Node 都可运行。

来源：`src/react/export/animated-webp.ts:88`

### `normalizeWorkspaceLayout`

```ts
function normalizeWorkspaceLayout(input: unknown): WorkspaceLayout
```

来源：`src/react/layout/workspace-layout.ts:75`

### `parseCanvasPayload`

```ts
function parseCanvasPayload(value: unknown): EditorDocument | undefined
```

取出文档；不是新版封装时返回 undefined。

返回 undefined 而不是抛错：旧数据是**正常情况**，调用方据此转入 legacy 迁移。

来源：`src/react/project/canvas-payload.ts:41`

### `projectErrorNoticeKey`

```ts
function projectErrorNoticeKey(code: string): string
```

结构化错误 → i18n notice key（本地化文案在 bundles 里）。

来源：`src/react/project/project-document.ts:492`

### `renderExportFileName`

```ts
function renderExportFileName(template: string, documentName: string, now: Date = new Date()): string
```

把模板渲染成文件名（不含扩展名）。

来源：`src/react/export/export-options.ts:80`

### `resetFontLoaderForTests`

```ts
function resetFontLoaderForTests(): void
```

仅供测试：重置注入记录。

来源：`src/react/fonts/font-loader.ts:125`

### `resolveEntryLayerId`

```ts
function resolveEntryLayerId(context: EditorContextValue): string | undefined
```

入口目标图层：编辑目标优先，再看选区里的第一个图片图层。

必须是 `.find` 而不是 `.some`：beginWarp()/beginTexture() 取的是第一个候选。
用 `.some` 会在「选区里第一个图层不是图片、后面某个是图片」时判定为可用，
而真实入口仍然失败——菜单亮着、点了只弹提示，正是这条分支要消灭的分叉。

来源：`src/react/actions/layer-entry.ts:36`

### `runAction`

```ts
function runAction(action: ActionDescriptor, context: EditorContextValue): Promise<void>
```

执行动作并把同步/异步结果统一成 Promise。

返回 Promise 而不是 void：调用方（菜单、命令面板）必须能挂错误处理，
动作内部失败不许变成未处理的 rejection。同步 throw 也要转成 rejected promise ——
否则它会从 click handler 里直接冒出去，绕过调用方的 catch。

来源：`src/react/actions/registry.ts:140`

### `safeExportFileName`

```ts
function safeExportFileName(name: string, fallback = 'untitled'): string
```

去掉路径分隔符与控制字符，得到一个能落盘的名字。

非法字符替换成 `_` 而不是删除：删除会把 `a/b` 变成 `ab`，两个不同名字相撞。

来源：`src/react/export/export-options.ts:70`

### `serializeCanvasPayload`

```ts
function serializeCanvasPayload(document: EditorDocument): CanvasPayload
```

把文档包成可存的画布数据。

来源：`src/react/project/canvas-payload.ts:23`

### `setFontBasePath`

```ts
function setFontBasePath(basePath: string): void
```

来源：`src/react/fonts/font-loader.ts:45`

### `textureEntryGate`

```ts
function textureEntryGate(context: EditorContextValue, targetLayerId?: string): LayerEntryGate
```

贴图入口：目标可重采样 + 后端实现并声明了 texture-composite。

来源：`src/react/actions/layer-entry.ts:91`

### `toExportBackground`

```ts
function toExportBackground(options: ExportOptions): ExportDocumentBackground
```

把面板选项翻译成导出 API 需要的背景参数。

来源：`src/react/export/export-options.ts:97`

### `useEditor`

```ts
function useEditor(): EditorContextValue
```

来源：`src/react/editor/editor-context.ts:234`

### `useEditorSession`

```ts
function useEditorSession(): EditorSessionValue
```

来源：`src/react/session/editor-session-context.ts:9`

### `useWorkspaceLayout`

```ts
function useWorkspaceLayout(storage: LayoutStorage, onDiagnostic?: (diagnostic: EditorDiagnostic) => void): WorkspaceLayoutController
```

来源：`src/react/layout/use-workspace-layout.ts:49`

### `validateEditorAgentRequest`

```ts
function validateEditorAgentRequest(value: unknown): value is EditorAgentRequest
```

Validate the public request shape before dispatching it into an Editor Host.

来源：`src/react/agent/bridge-contract.ts:104`

### `warpEntryGate`

```ts
function warpEntryGate(context: EditorContextValue, targetLayerId?: string): LayerEntryGate
```

局部变形入口：目标可重采样 + 后端实现并声明了 local-warp。

来源：`src/react/actions/layer-entry.ts:65`

## 类（4）

### `ActionRegistry`

```ts
export class ActionRegistry {
  readonly #actions = new Map<string, ActionDescriptor>()
  readonly #listeners = new Set<ActionRegistryListener>()
  #revision = 0
  #snapshot: readonly ActionDescriptor[] | null = null
  readonly #groupSnapshots = new Map<ActionGroup, readonly ActionDescriptor[]>()

  
  get revision(): number {
    return this.#revision
  }

  register(action: ActionDescriptor): this {
    return this.registerAll([action])
  }

  registerAll(actions: readonly ActionDescriptor[]): this {
    const incoming = new Set<string>()
    for (const action of actions) {
      if (this.#actions.has(action.id) || incoming.has(action.id)) {
        throw new Error('Action "' + action.id + '" is already registered')
      }
      incoming.add(action.id)
    }
    for (const action of actions) this.#actions.set(action.id, action)
    if (actions.length > 0) {
      this.#invalidate()
      this.#emit()
    }
    return this
  }

```

Action Registry：动作的唯一注册表。

设计取舍：
- **重复 ID 直接抛错**。静默覆盖会让「菜单点了另一个动作」这种 bug 无法定位；
  注册发生在启动期，抛错是能立刻看到代价最小的方案。
- **批量注册是原子的**。先整批校验再写入，避免"注册到一半失败、注册表停在半成品"。
- **get 未知 ID 抛错**。调用方要么事先 has()，要么就该看到明确失败。

来源：`src/react/actions/registry.ts:15`

### `EditorAgentBridgeRuntime`

```ts
export class EditorAgentBridgeRuntime {
  private readonly sessions = new Map<string, ActiveSession>()

  openSession(
    input: {
      readonly ownerId: string
      readonly agentRunId: string
      readonly documentId: string
      readonly documentRevision: number
      readonly scope: EditorAgentScope
      readonly ttlMs?: number
    },
    host: EditorAgentHost,
  ): EditorAgentSessionTicket {
    const now = Date.now()
    this.pruneExpiredSessions(now)
    const snapshot = host.getSnapshot()
    const requestedScope = sanitizeScope(input.scope)
    const snapshotScope = sanitizeScope(snapshot.scope)
    if (
      !input.ownerId || input.ownerId.length > 255 || hasControlCharacters(input.ownerId)
      || !input.agentRunId || input.agentRunId.length > 128 || hasControlCharacters(input.agentRunId)
      || !input.documentId || input.documentId.length > 256 || hasControlCharacters(input.documentId)
      || !Number.isSafeInteger(input.documentRevision) || input.documentRevision < 0
    ) {
      throw new TypeError('Editor Agent session identity is invalid')
    }
    const ttlMs = input.ttlMs ?? DEFAULT_SESSION_TTL_MS
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_SESSION_TTL_MS) {
      throw new TypeError('Editor Agent session lifetime must be between 1ms and 15 minutes')
    }
    if (
      !requestedScope || !snapshotScope
      || snapshot.documentId !== input.documentId

```

In-process Host dispatcher. A network gateway should authenticate before
calling this class and provide the trusted principal out-of-band. Sessions
keep their live Host handle private and contain no browser image bytes.

来源：`src/react/agent/bridge-runtime.ts:272`

### `MemoryLayoutStorage`

```ts
export class MemoryLayoutStorage implements LayoutStorage {
  private readonly store = new Map<string, WorkspaceLayout>()

  load(key: string): WorkspaceLayout | null {
    const layout = this.store.get(key)
    return layout ? structuredClone(layout) : null
  }

  save(key: string, layout: WorkspaceLayout): void {
    this.store.set(key, structuredClone(layout))
  }
}
```

来源：`src/react/layout/memory-layout-storage.ts:3`

### `PanelErrorBoundary`

```ts
export class PanelErrorBoundary extends Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  state: PanelErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): PanelErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown): void {
    this.props.onDiagnostic?.({
      category: 'panel',
      code: 'panel-render-failed',
      message: `Panel render failed: ${this.props.panelId}`,
      cause: error,
    })
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="canvasforge-panel-error" data-panel-error={this.props.panelId}>
          <PanelErrorLabel />
        </div>
      )
    }
    return this.props.children
  }
}
```

来源：`src/react/workspace/panel-error-boundary.tsx:16`

## 常量与实例（51）

### `ADJUSTMENTS_PANEL_PLUGIN_ID`

```ts
const ADJUSTMENTS_PANEL_PLUGIN_ID: "canvasforge.builtin.adjustments-panel"
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:78`

### `adjustmentsPanelDefinition`

```ts
const adjustmentsPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/adjustments-panel.tsx:69`

### `ALL_FONTS`

```ts
const ALL_FONTS: readonly FontDefinition[]
```

来源：`src/react/fonts/font-catalog.ts:75`

### `APNG_PANEL_PLUGIN_ID`

```ts
const APNG_PANEL_PLUGIN_ID: "canvasforge.builtin.apng-panel"
```

来源：`src/react/plugins/builtin/apng-panel.tsx:628`

### `apngPanelDefinition`

```ts
const apngPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/apng-panel.tsx:619`

### `APPLICATION_MENUS`

```ts
const APPLICATION_MENUS: readonly ApplicationMenu[]
```

与传统图像编辑器对齐的顶层菜单，只保留已有能力的条目。

刻意没有 File：新建/打开/保存属于 Host 的文档生命周期
（编辑器不持有文件系统、也不猜存盘语义），这里不造假入口。

来源：`src/react/workspace/menu-model.ts:36`

### `CANVAS_PAYLOAD_FORMAT`

```ts
const CANVAS_PAYLOAD_FORMAT: "canvasforge-editor-document"
```

画布在服务端的存储封装。

后端历史上存的是 Fabric 画布 JSON，现在写入编辑器自己的文档，靠 `format` + `version`
区分新旧：没有 `format` 的就是旧数据，由宿主走 `importLegacyDocument` 迁移。

这个协议必须和文档结构一起演进，所以定义在编辑器里；宿主只负责存取字节，
不要各自判断"什么算新版画布"。

来源：`src/react/project/canvas-payload.ts:13`

### `CANVAS_PAYLOAD_VERSION`

```ts
const CANVAS_PAYLOAD_VERSION: 1
```

来源：`src/react/project/canvas-payload.ts:14`

### `CJK_FONTS`

```ts
const CJK_FONTS: readonly FontDefinition[]
```

中文字体：来自 fonts.font.im 的 css2 接口。

来源：`src/react/fonts/font-catalog.ts:41`

### `DEFAULT_EXPORT_OPTIONS`

```ts
const DEFAULT_EXPORT_OPTIONS: ExportOptions
```

来源：`src/react/export/export-options.ts:29`

### `EDGE_REFINE_TOOL_ID`

```ts
const EDGE_REFINE_TOOL_ID: "canvasforge.builtin.edge-refine"
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:26`

### `edgeRefineToolPresentation`

```ts
const edgeRefineToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:236`

### `EDITOR_AGENT_BRIDGE_VERSION`

```ts
const EDITOR_AGENT_BRIDGE_VERSION: "v1"
```

Versioned boundary between a trusted Editor Host and an Agent Bridge.
This contract deliberately contains asset references and revisions only;
browser Blobs, credentials and document mutation APIs stay inside the Host.

来源：`src/react/agent/bridge-contract.ts:6`

### `exportDocumentPng`

```ts
const exportDocumentPng: (input: ExportDocumentInput) => Promise<ExportDocumentResult>
```

> [!WARNING]
> 已标记为 deprecated，新代码请使用替代项。

来源：`src/react/export/export-document.ts:343`

### `FILE_NAME_TOKENS`

```ts
const FILE_NAME_TOKENS: readonly ["[filename]", "[datetime]", "[date]"]
```

文件名模板里可用的占位符，供面板展示说明。

来源：`src/react/export/export-options.ts:38`

### `FILL_TOOL_ID`

```ts
const FILL_TOOL_ID: "canvasforge.builtin.fill"
```

填充工具。

## 为什么单独做成工具

填充控件原先常驻在参数栏最左侧：不管当前在移动、选区还是裁切，那一排
颜色框和"前景填充/背景填充"按钮都在。它占了参数栏近一半宽度，把真正与
当前工具相关的参数挤出了可视区。

做成工具后，参数栏只在选中填充时才显示这些控件——这也是 Photoshop 的做法：
参数栏永远只回答"当前这个工具能调什么"。

来源：`src/react/plugins/builtin/fill-tool.tsx:17`

### `FILL_TOOL_PLUGIN_ID`

```ts
const FILL_TOOL_PLUGIN_ID: "canvasforge.builtin.fill-tool"
```

来源：`src/react/plugins/builtin/fill-tool.tsx:75`

### `fillToolPresentation`

```ts
const fillToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/fill-tool.tsx:65`

### `FONT_IM_CJK_URL`

```ts
const FONT_IM_CJK_URL: "https://fonts.font.im/css2?family=Ma+Shan+Zheng&family=Noto+Sans+SC:wght@100..900&family=Noto+Serif+SC:wght@200..900&family=ZCOOL+KuaiLe&family=ZCOOL+XiaoWei&family=Zhi+Mang+Xing&display=swap"
```

中文字体清单（css2 接口，支持可变字重）。

来源：`src/react/fonts/font-loader.ts:28`

### `FONT_IM_LATIN_URL`

```ts
const FONT_IM_LATIN_URL: "https://fonts.font.im/css?family=Open+Sans:400,300,300italic,400italic,600,600italic,700,700italic|Roboto:400,300,300italic,400italic,500,500italic,700,700italic|Lato:400,300italic,300,400italic,700|Oswald:400,300,700|Lora:400,400italic,700,700italic|Montserrat:400,700|Ubuntu:400,300,300italic,400italic,500,500italic,700,700italic|Droid+Serif:400,400italic,700,700italic|Indie+Flower|Poiret+One|Dosis:400,300,500,600,700|Lobster|Hind:400,300,500,600|Pacifico&display=swap"
```

拉丁字体清单（旧 css 接口，兼容老浏览器）。

来源：`src/react/fonts/font-loader.ts:32`

### `HISTORY_PANEL_ID`

```ts
const HISTORY_PANEL_ID: "canvasforge.builtin.history"
```

来源：`src/react/plugins/builtin/history-panel.tsx:7`

### `HISTORY_PANEL_PLUGIN_ID`

```ts
const HISTORY_PANEL_PLUGIN_ID: "canvasforge.builtin.history-panel"
```

来源：`src/react/plugins/builtin/history-panel.tsx:167`

### `historyPanelDefinition`

```ts
const historyPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/history-panel.tsx:158`

### `IMAGE_METADATA_PANEL_PLUGIN_ID`

```ts
const IMAGE_METADATA_PANEL_PLUGIN_ID: "canvasforge.builtin.image-metadata-panel"
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:438`

### `imageMetadataPanelDefinition`

```ts
const imageMetadataPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/image-metadata-panel.tsx:429`

### `LATIN_FONTS`

```ts
const LATIN_FONTS: readonly FontDefinition[]
```

拉丁字体：来自 fonts.font.im 的旧 css 接口。

来源：`src/react/fonts/font-catalog.ts:51`

### `LAYERS_PANEL_PLUGIN_ID`

```ts
const LAYERS_PANEL_PLUGIN_ID: "canvasforge.builtin.layers-panel"
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1792`

### `layersPanelDefinition`

```ts
const layersPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/layers-panel.tsx:1783`

### `LOADABLE_FONT_COUNT`

```ts
const LOADABLE_FONT_COUNT: number
```

目录里可加载的字体数量，供读屏与文档使用。

来源：`src/react/fonts/font-loader.ts:135`

### `MAGIC_BRUSH_TOOL_ID`

```ts
const MAGIC_BRUSH_TOOL_ID: "canvasforge.builtin.magic-brush"
```

魔法笔刷 与 边缘精修：两个**独立工具**。

## 为什么分开

它们是两种不同的判定：魔法笔刷按你涂抹的笔画重算前景/背景边界（保留或删除），
边缘精修针对毛发这类软边单独处理。合成一个工具再给个开关，等于让用户
先选工具再选模式，多一层心智负担。

参数放在顶部参数栏：工具条只负责"选哪个工具"，参数栏负责"这个工具调什么"。

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:25`

### `magicBrushToolPresentation`

```ts
const magicBrushToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/magic-brush-tool.tsx:227`

### `MASK_BRUSH_TOOL_PLUGIN_ID`

```ts
const MASK_BRUSH_TOOL_PLUGIN_ID: "canvasforge.builtin.mask-brush-tool"
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:102`

### `maskBrushToolPresentation`

```ts
const maskBrushToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/mask-brush-tool.tsx:94`

### `MASKS_PANEL_PLUGIN_ID`

```ts
const MASKS_PANEL_PLUGIN_ID: "canvasforge.builtin.masks-panel"
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1064`

### `masksPanelDefinition`

```ts
const masksPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/masks-panel.tsx:1055`

### `MOVE_TOOL_PLUGIN_ID`

```ts
const MOVE_TOOL_PLUGIN_ID: "canvasforge.builtin.move-tool"
```

来源：`src/react/plugins/builtin/move-tool.tsx:53`

### `moveToolPresentation`

```ts
const moveToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/move-tool.tsx:44`

### `PEN_TOOL_ID`

```ts
const PEN_TOOL_ID: "canvasforge.builtin.pen"
```

钢笔工具：逐个落点画出一条路径，回到起点闭合。

## 为什么自己做

Leafer 提供了路径图元与内部编辑器框架，但**没有发布钢笔工具**：
`@leafer-in/editor` 里 `editInner` 的默认值写着 `"PathEditor"`，
而该类从未注册（只有 `TextEditor` 注册了）。所以"点几下落一条路径"
这件事没有任何现成实现可复用。

这里只做"折线钢笔"：单击落点，回到起点（或双击/Enter）闭合。
贝塞尔手柄留到内部编辑器那一步再谈——先把"能画出一条可编辑路径"做出来。

来源：`src/react/plugins/builtin/pen-tool.tsx:21`

### `PEN_TOOL_PLUGIN_ID`

```ts
const PEN_TOOL_PLUGIN_ID: "canvasforge.builtin.pen-tool"
```

来源：`src/react/plugins/builtin/pen-tool.tsx:147`

### `penToolPresentation`

```ts
const penToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/pen-tool.tsx:138`

### `POINTER_TOOL_ID`

```ts
const POINTER_TOOL_ID: "canvasforge.builtin.pointer"
```

指针工具：拖动**选区内部**的像素。

与"移动"的区别：移动工具拖的是整个图层（或平移画布），指针工具只搬运选区里的
那块像素——就像 PS 里在选区内按下并拖动。没有选区时它不接管任何手势。

来源：`src/react/plugins/builtin/pointer-tool.tsx:12`

### `POINTER_TOOL_PLUGIN_ID`

```ts
const POINTER_TOOL_PLUGIN_ID: "canvasforge.builtin.pointer-tool"
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:50`

### `pointerToolPresentation`

```ts
const pointerToolPresentation: ToolPresentationDefinition
```

来源：`src/react/plugins/builtin/pointer-tool.tsx:41`

### `PROPERTIES_PANEL_PLUGIN_ID`

```ts
const PROPERTIES_PANEL_PLUGIN_ID: "canvasforge.builtin.properties-panel"
```

来源：`src/react/plugins/builtin/properties-panel.tsx:505`

### `propertiesPanelDefinition`

```ts
const propertiesPanelDefinition: PanelDefinition
```

来源：`src/react/plugins/builtin/properties-panel.tsx:496`

### `SELECTION_TOOL_PLUGIN_ID`

```ts
const SELECTION_TOOL_PLUGIN_ID: "canvasforge.builtin.selection-tool"
```

来源：`src/react/plugins/builtin/selection-tool.tsx:27`

### `selectionToolPresentation`

```ts
const selectionToolPresentation: ToolPresentationDefinition
```

Selection 工具（CUT-01C 阶段 1）。

只接入工具状态与标志位：选中本工具时 `activeToolId === 'canvasforge.builtin.selection'`，
与 Mask Brush 天然互斥（单值 `activeToolId`），且 `canvas-viewport` 的既有映射会把
引擎交互模式切回 `'select'`（非 mask-brush / 非 move 的默认分支），因此蒙版画笔
模式不会残留。Marquee/Lasso 交互与选区 overlay、Draft History 属 CUT-02/03 与后续
阶段，本文件不引入。

来源：`src/react/plugins/builtin/selection-tool.tsx:19`

### `SHAPE_TOOLS_PLUGIN_ID`

```ts
const SHAPE_TOOLS_PLUGIN_ID: "canvasforge.builtin.shape-tools"
```

来源：`src/react/plugins/builtin/shape-tools.tsx:86`

### `shapeToolPresentations`

```ts
const shapeToolPresentations: ToolPresentationDefinition[]
```

来源：`src/react/plugins/builtin/shape-tools.tsx:77`

### `SYSTEM_FONTS`

```ts
const SYSTEM_FONTS: readonly FontDefinition[]
```

始终可用的系统字体（不依赖网络）。

来源：`src/react/fonts/font-catalog.ts:69`

### `WORKSPACE_LAYOUT_KEY`

```ts
const WORKSPACE_LAYOUT_KEY: "canvasforge.editor.workspace.layout.v1"
```

来源：`src/react/layout/types.ts:32`

## 类型别名（62）

### `ActionDescriptor`

```ts
export interface ActionDescriptor {
  
  readonly id: string
  
  readonly labelKey: string
  readonly group: ActionGroup
  readonly shortcut?: ActionShortcut
  
  readonly aliases?: readonly ActionShortcut[]
  
  readonly disabledReasonKey?: string
  
  disabledReason?(context: EditorContextValue): string | undefined
  isEnabled?(context: EditorContextValue): boolean
  
  isChecked?(context: EditorContextValue): boolean
  run(context: EditorContextValue): void | Promise<void>

```

一个可执行动作的完整描述。

Menu、未来的 Command Palette 与快捷键分发都读同一份描述：
谁触发不重要，动作语义只有一处定义。

来源：`src/react/actions/types.ts:27`

### `ActionGroup`

```ts
export type ActionGroup = 'edit' | 'select' | 'image' | 'layer' | 'view'
```

Action 的菜单归属。

同一个 Action 只能挂在一个组里：分组决定它出现在哪个 Application Menu，
也决定了「同一个操作不会同时出现在两处」这条信息架构约束
（见 docs/02-information-architecture/menu.md）。

来源：`src/react/actions/types.ts:10`

### `ActionRegistryListener`

```ts
export type ActionRegistryListener = (registry: ActionRegistry) => void
```

来源：`src/react/actions/registry.ts:4`

### `ActionShortcut`

```ts
export interface ActionShortcut {
  readonly key: string
  
  readonly mod?: boolean
  readonly shift?: boolean
  readonly alt?: boolean
}
```

快捷键描述：只描述键位，具体修饰键文本由渲染层按平台格式化。

来源：`src/react/actions/types.ts:13`

### `AnimatedPngInput`

```ts
export interface AnimatedPngInput {
  readonly document: EditorDocument
  readonly processor: Pick<ImageProcessor, 'apngFrames' | 'apngEncode' | 'apngInfo'>
  readonly engine?: AnimatedEngine
  readonly background?: ExportDocumentBackground
  
  readonly quality?: number
  
  readonly fullFrames?: boolean
}
```

来源：`src/react/export/apng-document-export.ts:24`

### `AnimatedPngResult`

```ts
export interface AnimatedPngResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly frameCount: number
}
```

来源：`src/react/export/apng-document-export.ts:35`

### `AnimatedWebpResult`

```ts
export interface AnimatedWebpResult {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly frameCount: number
}
```

来源：`src/react/export/animated-webp.ts:5`

### `ApplicationMenu`

```ts
export interface ApplicationMenu {
  readonly id: string
  readonly labelKey: string
  readonly items: readonly ApplicationMenuItem[]
}
```

来源：`src/react/workspace/menu-model.ts:21`

### `ApplicationMenuItem`

```ts
export type ApplicationMenuItem = MenuActionItem | MenuSeparatorItem
```

来源：`src/react/workspace/menu-model.ts:19`

### `ApplyUnpackedProjectResult`

```ts
export type ApplyUnpackedProjectResult = ApplyUnpackedProjectSuccess | ProjectFailure
```

来源：`src/react/project/project-document.ts:65`

### `BuildPackRequestResult`

```ts
export type BuildPackRequestResult = BuildPackRequestSuccess | ProjectFailure
```

来源：`src/react/project/project-document.ts:55`

### `CanvasPayload`

```ts
export interface CanvasPayload {
  readonly format: typeof CANVAS_PAYLOAD_FORMAT
  readonly version: number
  readonly document: EditorDocument
}
```

来源：`src/react/project/canvas-payload.ts:16`

### `EditorAgentAssetRef`

```ts
export interface EditorAgentAssetRef {
  readonly assetId: string
  readonly revision: string
  readonly mimeType: 'image/png' | 'image/webp' | 'image/jpeg'
  readonly width: number
  readonly height: number
}
```

来源：`src/react/agent/bridge-contract.ts:39`

### `EditorAgentErrorCode`

```ts
export type EditorAgentErrorCode =
  | 'UNAUTHENTICATED'
  | 'SESSION_EXPIRED'
  | 'WRONG_DOCUMENT'
  | 'STALE_REVISION'
  | 'SCOPE_DENIED'
  | 'UNSUPPORTED_OPERATION'
  | 'INVALID_ARGUMENT'
  | 'EDITOR_UNAVAILABLE'
```

来源：`src/react/agent/bridge-contract.ts:64`

### `EditorAgentHost`

```ts
export interface EditorAgentHost {
  getSnapshot(): EditorAgentHostSnapshot
  getContext(scope: EditorAgentScope, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  proposeCutout(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Omit<EditorAgentProposal, 'provenance' | 'requiresUserAcceptance'>>
  proposeMaskRefine(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Omit<EditorAgentProposal, 'provenance' | 'requiresUserAcceptance'>>
  previewPatch(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  rejectPatch(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  getJob(inputs: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>
  discardResult?(result: unknown): void
}
```

来源：`src/react/agent/bridge-runtime.ts:27`

### `EditorAgentHostSnapshot`

```ts
export interface EditorAgentHostSnapshot {
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
}
```

来源：`src/react/agent/bridge-runtime.ts:21`

### `EditorAgentOperation`

```ts
export type EditorAgentOperation =
  | 'editor.get_context'
  | 'editor.propose_cutout'
  | 'editor.propose_mask_refine'
  | 'editor.preview_patch'
  | 'editor.reject_patch'
  | 'editor.get_job'
```

来源：`src/react/agent/bridge-contract.ts:8`

### `EditorAgentProposal`

```ts
export interface EditorAgentProposal {
  readonly proposalId: string
  readonly documentId: string
  readonly baseRevision: number
  readonly scope: EditorAgentScope
  readonly status: 'preview' | 'stale' | 'accepted' | 'rejected' | 'expired'
  readonly previewAsset?: EditorAgentAssetRef
  readonly provenance: {
    readonly agentRunId: string
    readonly skillId: string
    readonly providerId?: string
    readonly model?: string
  }
  
  readonly requiresUserAcceptance: true
}
```

来源：`src/react/agent/bridge-contract.ts:47`

### `EditorAgentRequest`

```ts
export interface EditorAgentRequest {
  readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION
  readonly requestId: string
  readonly sessionId: string
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
  readonly operation: EditorAgentOperation
  readonly inputs: Readonly<Record<string, unknown>>
}
```

来源：`src/react/agent/bridge-contract.ts:28`

### `EditorAgentResponse`

```ts
export type EditorAgentResponse<T = unknown> =
  | { readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION; readonly requestId: string; readonly ok: true; readonly result: T }
  | { readonly protocolVersion: typeof EDITOR_AGENT_BRIDGE_VERSION; readonly requestId: string; readonly ok: false; readonly error: { readonly code: EditorAgentErrorCode; readonly retryable: boolean } }
```

来源：`src/react/agent/bridge-contract.ts:74`

### `EditorAgentScope`

```ts
export type EditorAgentScope =
  | { readonly kind: 'document' }
  | { readonly kind: 'mask'; readonly layerId: string; readonly sessionRevision: number }
```

来源：`src/react/agent/bridge-contract.ts:16`

### `EditorAgentSessionTicket`

```ts
export interface EditorAgentSessionTicket {
  readonly sessionId: string
  readonly documentId: string
  readonly documentRevision: number
  readonly scope: EditorAgentScope
  readonly expiresAt: string
}
```

Public, non-identifying session handle that may be handed to a Host channel.

来源：`src/react/agent/bridge-contract.ts:21`

### `EditorAgentTrustedCall`

```ts
export interface EditorAgentTrustedCall {
  
  readonly ownerId: string
  readonly agentRunId: string
  readonly skillId: string
}
```

来源：`src/react/agent/bridge-runtime.ts:38`

### `EditorBuiltinPluginOptions`

```ts
export interface EditorBuiltinPluginOptions {
  
  readonly layersMenu?: import('../plugins/builtin/layer-actions-menu.js').LayerActionsMenuConfig
}
```

内置插件的配置项。

## 为什么需要

`EditorWorkspace` 默认会注册 12 个内置插件。`plugins` prop 是**追加**语义
（`[...builtin, ...plugins]`），因此 Host 无法通过它来**配置**内置插件——
传一个 `createLayersPanelPlugin({ menu })` 只会注册第二个图层面板。

这里提供按插件配置的通道：内置工厂在构造时读取对应字段。

来源：`src/react/workspace/editor-workspace.tsx:59`

### `EditorContextValue`

```ts
export interface EditorContextValue {
  document: EditorDocument
  getCurrentDocument(): EditorDocument
  engine: EditorEngine | null
  
  resizeMode: ResizeMode
  engineFactory: EngineFactory
  processor: ImageProcessor | null
  commandManager: CommandManager | null
  history: HistoryState
  interactionSession: InteractionSession | null
  selection: readonly string[]
  setSelection(ids: readonly string[]): void
  pixelSelection: SelectionState | undefined
  setPixelSelection(selection: SelectionState | undefined): void
  
  selectionDraft: SelectionDraftState
  selectionDraftActions: SelectionDraftActions
  
  editTarget: SelectionEditTarget | null
  setEditTarget(target: SelectionEditTarget | null): void
  
  selectionMode: SelectionMode
  setSelectionMode(mode: SelectionMode): void
  
  objectSelectionProviders: readonly ObjectSelectionProvider[]
  
  objectSelection: ObjectSelectionState

```

来源：`src/react/editor/editor-context.ts:54`

### `EditorDiagnostic`

```ts
export interface EditorDiagnostic {
  category: EditorDiagnosticCategory
  code: string
  message: string
  cause?: unknown
}
```

来源：`src/react/types.ts:3`

### `EditorDiagnosticCategory`

```ts
export type EditorDiagnosticCategory = 'engine' | 'plugin' | 'panel' | 'layout'
```

来源：`src/react/types.ts:1`

### `EditorSessionProviderProps`

```ts
export interface EditorSessionProviderProps {
  engineFactory: EngineFactory
  document: EditorDocument
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
  children: React.ReactNode
}
```

来源：`src/react/session/types.ts:18`

### `EditorSessionStatus`

```ts
export type EditorSessionStatus =
  | { state: 'idle' }
  | { state: 'mounting' }
  | { state: 'ready'; engine: EditorEngine }
  | { state: 'error'; error: unknown }
```

来源：`src/react/session/types.ts:6`

### `EditorSessionValue`

```ts
export interface EditorSessionValue {
  status: EditorSessionStatus
  setMountElement(element: HTMLElement | null): void
  retry(): void
}
```

来源：`src/react/session/types.ts:12`

### `EditorWorkspaceProps`

```ts
export interface EditorWorkspaceProps {
  engineFactory: EngineFactory
  document: EditorDocument
  plugins?: readonly ReactEditorPlugin[]
  
  builtinPluginOptions?: EditorBuiltinPluginOptions
  
  showExportControls?: boolean
  
  showMenuBar?: boolean
  
  actionRegistry?: ActionRegistry
  
  onActionError?(error: unknown, actionId: string): void
  layoutStorage?: LayoutStorage
  className?: string
  theme?: 'dark' | 'light'
  onDiagnostic?(diagnostic: EditorDiagnostic): void
  documents?: readonly EditorDocument[]
  activeDocumentId?: string

```

来源：`src/react/workspace/editor-workspace.tsx:64`

### `ExportBackgroundChoice`

```ts
export type ExportBackgroundChoice = 'document' | 'transparent' | 'custom-color'
```

背景处理方式（面板取值，与 `ExportDocumentBackground` 的 kind 一一对应）。

来源：`src/react/export/export-options.ts:15`

### `ExportDocumentBackground`

```ts
export type ExportDocumentBackground =
  | { readonly kind: 'document' }
  | { readonly kind: 'transparent' }
  | { readonly kind: 'custom-color'; readonly color: string }
  | { readonly kind: 'custom-image'; readonly image: RgbaImage; readonly fit?: 'cover' | 'stretch' }
```

CUT-EXPORT-01：导出背景策略（默认 document 保持既有行为）。

来源：`src/react/export/export-document.ts:57`

### `ExportDocumentInput`

```ts
export interface ExportDocumentInput {
  readonly document: EditorDocument
  
  readonly processor?: Pick<ImageProcessor, 'export'> | null
  
  readonly resolver?: WandAssetResolver
  
  readonly rasterizer?: WandRasterizer
  
  readonly encodePng?: (image: RgbaImage) => Promise<Blob>
  
  readonly background?: ExportDocumentBackground
  
  readonly format?: ExportFormat
  
  readonly quality?: number
  
  readonly renderRgba?: (options: { transparent: boolean }) => Promise<RgbaImage | undefined>
}
```

来源：`src/react/export/export-document.ts:139`

### `ExportDocumentResult`

```ts
export type ExportDocumentResult = ExportDocumentSuccess | ExportDocumentFailure
```

来源：`src/react/export/export-document.ts:54`

### `ExportFormat`

```ts
export type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp'
```

导出格式（MIME）。

来源：`src/react/export/export-document.ts:167`

### `ExportOptions`

```ts
export interface ExportOptions {
  readonly background: ExportBackgroundChoice
  
  readonly customColor?: string
  
  readonly fileNameTemplate: string
  readonly format: ExportFormat
  readonly quality: ExportQuality
}
```

来源：`src/react/export/export-options.ts:17`

### `ExportQuality`

```ts
export type ExportQuality = 'original' | 'high' | 'medium' | 'small'
```

压缩档位。只有 JPEG 是有损的，其余格式忽略此设置。

来源：`src/react/export/export-options.ts:12`

### `FontDefinition`

```ts
export interface FontDefinition {
  
  readonly family: string
  
  readonly labelZh: string
  
  readonly labelEn: string
  readonly scripts: readonly FontScript[]
  
  readonly weights: readonly number[]
  
  readonly loadable: boolean
}
```

来源：`src/react/fonts/font-catalog.ts:26`

### `FontLoaderOptions`

```ts
export interface FontLoaderOptions {
  
  readonly provider?: FontProvider
  
  readonly stylesheetUrl?: string
  
  readonly container?: HTMLElement
}
```

来源：`src/react/fonts/font-loader.ts:18`

### `FontProvider`

```ts
export type FontProvider = 'font-im' | 'none'
```

来源：`src/react/fonts/font-loader.ts:16`

### `FontScript`

```ts
export type FontScript = 'cjk' | 'latin'
```

来源：`src/react/fonts/font-catalog.ts:24`

### `LayerActionsMenuConfig`

```ts
export interface LayerActionsMenuConfig {
  
  readonly actions?: readonly string[]
  
  readonly visible?: (actionId: string, context: LayerActionsMenuContext) => boolean
}
```

图层右键菜单的可配置项。

## 为什么需要它

菜单原有 16 项且全部常驻：条件不满足时只置灰。对熟悉 Photoshop 的用户可接受，
对普通用户则是主要困惑来源——满屏灰项让人以为功能坏了。

Host 需要能**裁剪**（`actions` 白名单）并**按条件隐藏**（`visible`），
而不只是置灰。默认值保持原行为（全部显示），所以既有使用方不受影响。

来源：`src/react/plugins/builtin/layer-actions-menu.tsx:42`

### `LayerActionsMenuContext`

```ts
export interface LayerActionsMenuContext {
  
  readonly layer: import('../../../core/index.js').EditorLayer | undefined
  
  readonly hasSelection: boolean
  
  readonly isImageLayer: boolean
  
  readonly isPngAsset: boolean
  
  readonly hasMask: boolean
}
```

传给 `visible` 谓词的上下文，避免调用方自行推导状态。

来源：`src/react/plugins/builtin/layer-actions-menu.tsx:58`

### `LayerEntryFailure`

```ts
export type LayerEntryFailure =
  | 'noImageLayer'
  | 'layerLocked'
  | 'noSourceAsset'
  | 'svgSource'
  | 'noDimension'
  | 'unsupported'
```

变形/贴图入口的失败原因。

与 warp-integration / texture-apply 里的 reason 一一对应，只是去掉了调用方各自的命名差异。

来源：`src/react/actions/layer-entry.ts:9`

### `LayerEntryGate`

```ts
export interface LayerEntryGate {
  readonly enabled: boolean
  readonly layerId?: string
  readonly failure?: LayerEntryFailure
}
```

入口判定结果；`enabled` 为 false 时 `failure` 一定有值。

`targetLayerId` 可选：图层右键菜单判定的是**右键点中的那个图层**，不是当前选区；
传了就只查它，不传才按「编辑目标 → 选区」的顺序解析。

来源：`src/react/actions/layer-entry.ts:23`

### `LayoutStorage`

```ts
export interface LayoutStorage {
  load(key: string): WorkspaceLayout | null | Promise<WorkspaceLayout | null>
  save(key: string, layout: WorkspaceLayout): void | Promise<void>
}
```

来源：`src/react/layout/types.ts:27`

### `MenuActionItem`

```ts
export interface MenuActionItem {
  readonly kind: 'action'
  
  readonly id: string
}
```

Application Menu 的结构（当前五个顶层菜单）。

菜单只描述"顺序与分组"，动作语义全部在 Action Registry 里：
同一动作不会因为出现在菜单里就必须再实现一遍。

来源：`src/react/workspace/menu-model.ts:7`

### `MenuBarProps`

```ts
export interface MenuBarProps {
  
  registry?: ActionRegistry
  
  platform?: ShortcutPlatform
  
  onActionError?(error: unknown, actionId: string): void
  className?: string
}
```

来源：`src/react/workspace/menu-bar.tsx:22`

### `MenuSeparatorItem`

```ts
export interface MenuSeparatorItem {
  readonly kind: 'separator'
  
  readonly id: string
}
```

来源：`src/react/workspace/menu-model.ts:13`

### `PanelDefinition`

```ts
export interface PanelDefinition {
  id: string
  title: string
  
  titleKey?: string
  component: ComponentType<PanelProps>
  defaultDock: 'right-top' | 'right-bottom'
  order?: number
  minSize?: number
}
```

来源：`src/react/plugins/types.ts:39`

### `PanelProps`

```ts
export interface PanelProps {
  panelId: string
}
```

来源：`src/react/plugins/types.ts:15`

### `ProjectExtras`

```ts
export interface ProjectExtras {
  
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly pluginData?: Readonly<Record<string, CanvasforgePluginDataNamespace>>
  readonly extensions?: Readonly<Record<string, unknown>>
  readonly createdAt?: string
  
  readonly metadata?: Readonly<Record<string, CanvasforgeEntryPayload>>
}
```

E4-CANVASFORGE-02：编辑器文档 ↔ `.mopng` PackRequest / Unpack 结果的纯函数转换。

容器权威读写仍在 Rust（WASM）；这里只做：
- 把已确认文档中的 data URL 资产解码成字节、派生容器 asset kind/path；
- 把打开时保留的 project extras（未知 manifest 字段/pluginData/extensions/createdAt）回填；
- 把 unpack 结果重建为编辑器文档（资产重新编码为 data URL）并透传迁移/诊断。

来源：`src/react/project/project-document.ts:24`

### `ReactEditorPlugin`

```ts
export interface ReactEditorPlugin {
  id: string
  version: string
  setup(context: ReactPluginSetupContext): void | PluginCleanup
}
```

来源：`src/react/plugins/types.ts:50`

### `ReactPluginSetupContext`

```ts
export interface ReactPluginSetupContext {
  registerToolPresentation(definition: ToolPresentationDefinition): Unregister
  registerPanel(definition: PanelDefinition): Unregister
  
  registerObjectSelectionProvider(provider: ObjectSelectionProvider): Unregister
}
```

来源：`src/react/plugins/types.ts:56`

### `ShortcutEvent`

```ts
export interface ShortcutEvent {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
  readonly altKey: boolean
  readonly code?: string
}
```

键位匹配用的最小事件形状。

只声明判定真正读的字段：KeyboardEvent 与 React 的合成事件都能直接传进来，
测试也不必伪造整个事件对象。分发器（dispatch.ts）复用它，
于是新增字段（例如 `repeat`）只需改这里一处。

来源：`src/react/actions/shortcut.ts:12`

### `ShortcutPlatform`

```ts
export type ShortcutPlatform = 'mac' | 'other'
```

来源：`src/react/actions/shortcut.ts:3`

### `ToolIconProps`

```ts
export interface ToolIconProps {
  active: boolean
  disabled: boolean
}
```

来源：`src/react/plugins/types.ts:6`

### `ToolOptionsProps`

```ts
export interface ToolOptionsProps {
  toolId: string
}
```

来源：`src/react/plugins/types.ts:11`

### `ToolPresentationDefinition`

```ts
export interface ToolPresentationDefinition {
  toolId: string
  label: string
  
  labelKey?: string
  icon: ComponentType<ToolIconProps>
  order?: number
  disabled?: boolean
  optionsComponent?: ComponentType<ToolOptionsProps>
  
  groupId?: string
  
  groupLabelKey?: string
}
```

来源：`src/react/plugins/types.ts:19`

### `WorkspaceLayout`

```ts
export interface WorkspaceLayout {
  version: 1
  rightDockWidth: number
  rightDockCollapsed: boolean
  rightDockSplit: number
  upperPanelId: string | null
  lowerPanelId: string | null
  
  hiddenPanelIds?: readonly string[]
  
  panelIds?: readonly string[]
  
  collapsedPanelIds?: readonly string[]
}
```

来源：`src/react/layout/types.ts:1`

### `WorkspaceLayoutController`

```ts
export interface WorkspaceLayoutController {
  
  togglePanelCollapsed(panelId: string): void
  layout: WorkspaceLayout
  loaded: boolean
  setDockWidth(width: number): void
  setDockSplit(split: number): void
  setDockCollapsed(collapsed: boolean): void
  setPanel(region: 'upper' | 'lower', panelId: string | null): void
  
  togglePanelVisible(panelId: string): void
  commit(): Promise<void>
  reset(): Promise<void>
}
```

来源：`src/react/layout/use-workspace-layout.ts:19`
