<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/reference/changelog/ · 版本 v0.4.2-alpha · 源文件 CHANGELOG.md -->

# Changelog

本项目所有值得注意的变更都记录在这里。格式遵循
[Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.4.2-alpha] - 2026-12-07

主题：**README 加 M8ven 徽章**——记录本项目在 M8ven 的 MCP 评分入口，其余内容不变。

### Added

- README 徽章区新增 M8ven Score 徽章（链接到 `https://m8ven.ai/mcp/jkin8010-canvasforge-editor-pv4j6e`）。

## [0.4.1-alpha] - 2026-12-03

主题：**文档站上线**——对外接口文档、使用文档与 Playground 展示页由 CI 生成并发布到 `gh-pages`；同一份文档同时对 agent 开放 Markdown 出口。

### Added

- `scripts/docs/`：零新依赖的文档站生成器。`markdown.mjs` 渲染 GFM 子集（标题锚点、表格、列表、引用、围栏代码）、`build-site.mjs` 出导航/面包屑/翻页/搜索索引/版本快照、`extract-api.mjs` 用 TypeScript Compiler API 从各入口的 `index.ts` 抽取导出符号、`serve.mjs` 本地预览、`publish-gh-pages.sh` 发布。
- 使用指南 `docs/guide/`：快速开始、核心概念、React 工作区、核心模型、渲染引擎、图像处理器、导出、扩展、测试；API 参考按 10 个包入口自动生成。
- Playground 展示页编入站点 `/playground/`，`playground:build` 用 `vite base` 注入部署子路径。
- 每页在 `index.html` 旁落同名 `.md`（正文一字不动，头部一行出处注释），页面顶部给「复制 Markdown / 原文 `.md`」，head 里给 `<link rel="alternate" type="text/markdown">`；站点根输出 `llms.txt`（分节索引 + 一句摘要）与 `llms-full.txt`（整站拼版）。
- `.github/workflows/docs.yml`：PR 上只构建、非 PR 事件发布到 `gh-pages`；发布版本时另存 `/v<version>/` 快照并更新 `versions.json`。
- 站点 Logo（`docs/assets/logo.png`、`apple-touch-icon.png`、`favicon.png`）与 README 徽章（npm 版本、周下载、在线文档、许可证、Node 版本）。

### Changed

- `playground/rust-wasm-processor.ts`、`playground/project-io.ts`：WASM 与素材地址由根绝对路径改为 `document.baseURI` 相对解析，站点部署在 `/<repo>/` 子路径下不再 404。
- README / README.zh-CN 的文档区指向 `llms.txt` 与每页 `.md`。
- 发布通道改回 npm 的 `latest`：此前 `.github/workflows/release.yml` 把带 `-alpha` 的版本一律发到
  `alpha` dist-tag，`latest` 就停在第一次发布会（0.1.0-alpha）上——npmjs.com 的包页面、裸
  `npm install @jkin8010/canvasforge-editor` 和页面上的 README 全部跟随 `latest`，于是长期显示 /
  安装旧版本。现在默认发 `latest`（预发布身份由版本号里的 `-alpha` 表达），`workflow_dispatch`
  保留 `dist_tag` 输入用于一次性发到独立通道。`tests/meta/release-workflow.test.ts` 钉住该策略。

## [0.4.0-alpha] - 2026-12-02

主题：**键位表收回注册表**（ROADMAP 0.4 第 2 项）——菜单、快捷键与宿主扩展读同一张表。

### Added

- `src/react/actions/dispatch.ts`：`findShortcutAction(actions, event, platform, isEnabled?)` —— 按注册顺序返回第一个
  键位命中**且可用**的动作。门禁作为查找条件（而不是命中之后再判）：禁用的候选不该遮住后面同键位、确实可用的动作，
  否则那条键会变成"按下去什么都不做"。`ShortcutEvent` 的形状也从这里收敛到 `shortcut.ts`，三处内联拷贝合并成一处。
- `src/react/actions/default-registry.ts`：`getDefaultActionRegistry()` 直接返回 `builtinActionRegistry`，不再另建副本
  —— 两份"内置动作"并存时，按旧文档 register 到 `builtinActionRegistry` 的动作对两个分发器都不可见。
- `ActionDescriptor.aliases`：只参与分发、不参与渲染的备用键位（`edit.redo` 的 `Ctrl+Y`）。写成第二个动作会让菜单
  出现两行同样的项，违反"一个操作只出现在一处"。
- `matchesActionShortcut(action, event, platform)`：主键位 + 备用键位的统一判定，两个分发器共用。

### Changed

- `src/react/editor/editor-provider.tsx`：删掉两处手写键位表（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 与 Cmd+A / Cmd+Shift+I / Cmd+D），
  改为读取注册表并调用与菜单相同的 `runAction`。捕获阶段监听、作用域判定、Delete/Backspace 与 resize-mode 切换保持不变。
  文本录入控件里现在对全部动作让开（此前只有选区动作让开，输入框里的 ⌘Z 会被当成文档撤销），只保留拦截 ⌘D 的浏览器"添加收藏"
  ——且这条按**按键**判定，不再按 `select.deselect` 这个 id（Host 换掉该动作后书签对话框不该重新冒出来）。
  新增 `actionRegistry` / `onActionError` 两个 prop：Host 注入的注册表同时喂给菜单栏与这里，动作失败走与菜单同一个出口。
  监听补上 `event.defaultPrevented` 与 `event.repeat`（与菜单栏一致：一次按键一个动作，长按不连撤）；
  context 快照改用 `useLayoutEffect`，避免 commit 与 effect 之间落进来的按键按上一帧的门禁判定；
  禁用的**选区类**动作仍然吞掉按键（⌘A 交还给浏览器就是整页文字高亮），其余禁用键让原生行为照旧，
  Delete/Backspace 兜底不再被禁用的同键位动作挡住。
- `src/react/workspace/menu-bar.tsx`：缺省注册表改取 `getDefaultActionRegistry()`；快捷键匹配改用 `findShortcutAction`，
  因此 `Ctrl+Y` 这条别名在宿主注入的场景下也生效；门禁同样交给查找（禁用的候选不再遮住可用的同键位动作）。
  `registry` 的文档改为"共享实例可变，Host 应注入工作台级注册表"，不再声称缺省避开 `builtinActionRegistry`。
- `src/react/workspace/editor-workspace.tsx`：把 `actionRegistry` 与 `onActionError` 一并传给 `EditorProvider`，
  注入注册表时菜单与快捷键不再各读一份。

### Tests

- `tests/react/shortcut-dispatch.test.ts`：分发器按主键位/备用键位/注册顺序命中，未命中返回 `undefined`；
  默认注册表是同一实例、与 `builtinActionRegistry` 同一个对象，且带 `edit.redo` 的 `Ctrl+Y` 别名；
  `isEnabled` 谓词跳过禁用候选并命中后面的可用动作。
- `tests/react/shortcut.test.ts`：`matchesActionShortcut` 的主键位、别名、别名不越界（⌘Y 不命中撤销）。
- `tests/react/menu-bar.test.tsx`：别名键位能执行，且菜单只渲染主键位、不出现第二行；禁用的同键位动作不再遮住可用的那条。
- `tests/react/editor-provider-shortcuts.test.tsx`：注入的注册表真的被 provider 使用（不是进程内默认表）；
  禁用的 `select.all` 仍然 `preventDefault` 且不执行；`repeat` 与已 `defaultPrevented` 的事件都不执行。

## [0.3.1-alpha] - 2026-12-02

主题：模块整理——分层守得住、调用路径唯一、playground 纳入类型检查。

本轮不新增公开能力，只做重构与缺陷修复：迁移期留下的两个再导出壳被删除（调用方直指
`src/core/layers/*`），裁剪链解析从 O(N²) 降到 O(N)，审计与两轮 OCR 发现的模块归属、
生命周期、playground 状态与构建脚本问题逐条修掉。

### Added

- `tests/meta/layering.test.ts`：扫描 `src/{core,engine,processor}` 的 import 说明符，禁止 core→engine /
  processor / react / i18n / mcp、engine→react / i18n / mcp、processor→react / i18n / mcp 的反向依赖。
- `src/core/document/patch.ts`：`DocumentPatch` / `DocumentPathSegment` 的唯一定义处；`engine/types.ts`
  与 `core/document/index.ts` 均再导出，既有 import 路径不变。
- `src/core/color/png16-types.ts`：`Png16Image` 定义下沉，`src/processor/png16.ts` 再导出。
- `src/core/layers/mask-projection.ts`、`src/core/layers/clipping.ts`：从 `src/react/**` 下沉的纯文档数学。
  迁移期的 `src/react/selection/mask-projection.ts`、`src/react/clipping/clipping.ts` 两个再导出壳已删除——
  所有调用方（`clipping-patches` / `clipping-raster` / `selection-wand` / `trim-png-layer` / `layers-panel` /
  `masks-panel` 与四个测试）现在直接指向 `src/core/layers/*`，模块图里不再有指向已下沉语义的第二条路径。
- `playground/main.tsx` 新增 `detectImportFormat`（PNG magic / JPEG SOI 判格式）与 `editor.playground.importUnsupportedFormat`
  文案（en/zh 同步）。
- `experiments/rust-wasm-image-processor/scripts/build-wasm.mjs` 增加 `cargo` / `wasm-bindgen` 预检，
  缺工具时给出安装提示并以退出码 1 结束。
- `src/i18n/headless.ts` 与 `./i18n` 子路径导出：无 React 的 i18n 入口（`createI18n` / 类型 / bundles），
  比 `./react` 更轻，适合 CLI、MCP 与 SSR 侧复用。
- `src/mcp/types.ts`：`EditorMcpMode` / `EditorToolState` 的唯一定义处，断开
  `server.ts ↔ tools/document.ts` 的类型环。
- `tests/meta/layering.test.ts` 的 `barrel hygiene` 组：`src/{core,engine,processor}` 的成员不得 import
  本层 `index` 桶（桶反向依赖成员会成环，也让 tree-shaking 失效）。
- `src/core/actions` 的 `onDesignActionsReset(hook)`：内置动作注册标志跟随注册表生命周期，
  不再需要测试专用的 `resetBuiltinDesignActionFlagForTests`。
- `tests/i18n/bundles.test.ts`：`BASE_LOCALE_BUNDLES` 与 `SUPPORTED_LOCALES` 一一对应、headless 入口不含 React。
- `tests/i18n/no-bundles.test.ts`：从 `src/i18n/service.js` 直连（绕过包入口的 bundle 注册），
  钉住「一个语言包都没有」时 `createI18n` 抛 `I18N_NO_BUNDLES`，以及宿主传 `bundles` 时正常工作。
- `src/core/layers/clipping.ts` 的 `createSiblingLookup`：裁剪链逐跳解析改为「父级顺序缓存 + id→下标 Map」，整条链从 O(N²) 降到 O(N)。

### Fixed

- `src/engine/leafer/leafer-canvas-bridge.ts` 改从 `src/core/layers/*` 取投影与裁剪数学，断开
  `engine ↔ react` 的既有模块环。
- `src/core/color/downconvert.ts` 不再从 `processor/png16` 取类型（processor ↔ core 的类型级环）。
- `src/mcp/server.ts` 改用 core 的 `ensureBuiltinDesignActions()`，删掉自己那套 `builtinActionsRegistered`
  flag；注册表被测试重置后不会再出现“flag 说已注册、注册表其实为空”。
- `src/i18n/bundles/index.ts` 的 `export type { enUS as EnUSMessages }` 改为
  `export type EnUSMessages = typeof enUS`（前者导出的是 const 的“类型含义”，实际不可用）。
- `src/core/layers/mask-projection.ts` 的环保护改按**查找键**去重（`document.layers` 的键），
  不再按 `layer.id`：外部补丁写出的文档可以让 id 与键不一致，只按 id 去重会漏掉键级环并挂死；
  悬空 `parentId` 仍沿用旧语义（链到此为止，用已收集的祖先矩阵）。
- `playground/main.tsx` 的 `onDocumentChange` 改用 `activeDocumentRef.current.id` 判定基线：
  `EditorProvider` 只捕获首帧的闭包，切换文档（Selection→Mask 输出不换 `key`、不重挂载）后
  会拿旧文档 id 比较，把干净的基线文档标脏。
- `playground/main.tsx` 保存期间切到别的文档时，也在 `else` 分支清掉这次保存文档的脏标记：
  否则切回去仍提示未保存（基线/当前文档标记照旧不动）。
- `playground/main.tsx` 的 `importImage` 补 `resetProtectionRef.current = true`：导入整体换掉文档，
  旧文档的受保护资产键不清会让缓存永远删不掉。
- `playground/main.tsx` 不再自带一份 `resolveLocalStorage` 与内存 Storage：直接复用
  `src/react/layout/local-storage-layout-storage.ts` 的实现，拿不到存储就不传 `layoutStorage`，
  由 `EditorWorkspace` 退回内存布局。`inspectImageWithBrowser` 参数收窄为 `Uint8Array<ArrayBuffer>`，
  不再为满足 `BlobPart` 整份拷贝图片。
- `playground/photocraft-wasm-runtime.ts`：`numberValue` 接受数字串（JSON 里的 `"800"`），
  不再把合法文档判成非法尺寸；删掉 `nativeId` 别名，记录键的说明留在循环上方。
- `src/core/actions/builtin/index.ts`：订阅只在第一次 `ensure` 时建立，并把退订函数交给
  `import.meta.hot?.dispose`——只热更新这一个模块时，旧实例的钩子不会再永久留在数组里；
  注释里「package.json 声明了 sideEffects」的过时说法已改。
- `src/react/layout/use-workspace-layout.ts` 的 `reset` 依赖补上 `reportSaveFailure`，与 `commit` 一致。
- `src/engine/index.ts` 把 `./photocraft/index.js` 的四段导出合并成两段（值/类型各一），避免以后加导出时发散。
- `src/core/layers/clipping.ts` / `mask-projection.ts` 的 JSDoc 收拢：`findClippingBaseBelow` 上方
  两段注释只留一段描述函数做什么（实现史留在 CHANGELOG），`projectMaskIntoLeafSpace` 补完悬空的口径说明。
- `experiments/rust-wasm-image-processor`：`build-wasm.mjs` 读全部锁定版本并按「命中任一」放行、
  探测失败时带出 stderr、无 `Cargo.lock` 时不再传 `--locked`（此前该降级路径必定失败）；
  `benchmark-selection.mjs` 的产物缺失判定归一化反斜杠、`measure` 保留最快那次的输出；
  `src/main.ts` 给 `new URL(...)` 加 `@vite-ignore`（否则生产构建会指向 `dist/assets/` 的哈希副本）；
  `vite.config.ts` 按 `configResolved` 的 `build.outDir` 复制产物，并用 `Plugin` 类型标注插件对象。
- `src/react/layout/use-workspace-layout.ts`：读取已保存布局的 effect 只依赖 `storage`，回调与 i18n 走 ref；
  保存失败也改走 i18n 键（`editor.layout.saveFailed`）。
- `playground/main.tsx`：`layoutStorage` 提到模块级稳定引用（原先每次渲染新建，布局被反复重置）；
  导入按真实签名判格式并对失败收敛状态（不再留下已亮的 HDR 提示或卡在 loading）；
  脏标记改为逐文档记录，切换文档不再把未保存改动说成“未修改”；
  750ms 资产缓存轮询按内容签名去重，内容没变不再重渲染整棵树；
  `projectFailure` 复位 `projectStatus`；`ProjectIoBridgeError` 经 `playground/project-io.ts` 再导出。
- `src/i18n/service.ts` 的 `createI18n` 在没有任何 bundle 时抛 `I18N_NO_BUNDLES`：此前会静默把整屏文案
  渲染成 key。
- `src/engine/{leafer,photocraft}` 不再 import 自己的 `../index.js` 桶，`EditorEngine` 直接取自
  `src/engine/contract.ts`；`src/core/layers/*` 与 `src/processor/rust-wasm/worker.ts` 同样改为直连具体模块。
- `src/react/actions/index.ts` 不再导出全局单例 `builtinActionRegistry`：进程级可变单例不该出现在公开面上，
  `createBuiltinActions()` 仍可自行装配。
- `package.json`：删掉空的 `repository.directory`，补 `./i18n` 与 `./package.json` 子路径导出。
  **不声明 `sideEffects`**：i18n base bundle、本地资产 loader 与内置设计动作都靠模块顶层注册，
  声明 `"**/*.css"` 会让打包器把其余模块判成可摇掉，进而触发 `I18N_NO_BUNDLES`。
- `playground/main.tsx`：保存后的基线改为「真正写出去的那份文档」，保存期间的新改动不再被误判为已保存；
  流式保存的 notices 不再被覆盖（保留 `OPFS_FALLBACK`）；OPFS 写入失败会 `console.warn` 说明回退；
  复位/切换场景/打开工程都清空选区输出文档；处理器状态监听改为 `Set`，多订阅者不再互相顶掉；
  `activeDocumentRef` 的写入移出 render 体。
- `experiments/rust-wasm-image-processor/scripts/build-wasm.mjs`：crate 名从 `Cargo.toml` 读取、`wasm-bindgen`
  版本取自 `Cargo.lock`、工具探测改为 `--version`（Windows 无 `which`）、等 `close` 而非 `exit` 以免截断输出；
  预检同时校验 `wasm-bindgen` 版本等于 `Cargo.lock` 锁定值，`cargo build` 后校验 `.wasm` 产物确实存在。
- `playground` 首次进入类型检查（`tsconfig.json` 的 `include` 加入 `playground/**/*.ts` 与 `playground/**/*.tsx`）后
  暴露的 29 处既有类型漂移：`photocraft-wasm-runtime.ts` 的桥接类型（`RustWasmBridge`）、缺失的
  `PhotoCraftJsonValue` import、写死的渲染版本号、非法画布尺寸与缺失 `assetId` 的静默降级、
  `Uint8Array` 与 `BlobPart` 的兼容、`EditorDocument` 上并不存在的 `name`、`writer.discard()` 与
  `OpfsProjectWriter.abort()` 契约不一致等，全部按真实契约改齐。
- `src/core/layers/clipping.ts`：`clippingLayers()` 只返回解析干净的结果，带 `CLIPPING_BASE_MISSING`
  诊断的条目不再以「看似可用的 base」进入组合管线；裁剪链的隐式 base 回退不再把刚记入的图层
  当作已访问，混环检测重新生效。
- `src/core/layers/mask-projection.ts`：`invertAffine2D` 保留近似零行列式的符号（把负值一律夹到
  `+1e-12` 会得到反号的巨量逆矩阵，整张蒙版静默变全透明）；`layerDocumentMatrix` 加父链环保护，
  外部补丁写出 `parentId` 互指的文档不再无限递归；越界蒙版像素的 alpha 用 `?? 0` 而不是 `?? 255`。
  回归用例见 `tests/react/clipping.test.ts`（`clippingLayers`）与 `tests/react/mask-projection.test.ts`（`degenerate matrices`）。
- `experiments/rust-wasm-image-processor/scripts/benchmark-selection.mjs`：产物缺失时不再于 import 阶段崩
  （改为带提示的动态 import），计时统一为「1 次热身 + 2 次取最小」。
- `playground/main.tsx`：导入图片前先走 `confirmDiscardIfDirty()`，不再静默丢弃未保存改动；保存完成时区分
  「保存期间又改了同一份文档」（仍 dirty、基线前进）与「保存期间切到了另一份文档」（不动这一份的基线）；
  `onDocumentChange` 判定文档干净时同步复位 `projectDirty`，状态栏不再停在「未保存」；资产快照签名改用 `JSON.stringify` 结构化比较，`key:updatedAt:byteSize` 里出现分隔符也不会误判；
  包住整段导入的 no-op `try { } catch (error) { throw error }` 已删除（失败点都在改状态之前，调用方照原样收到异常）。
- `playground/photocraft-wasm-runtime.ts`：原生层登记表统一以 `document.layers` 的记录键（`layerId`）为 key——
  `applyNativeTransforms` 用 `patch.path[1]` 查表，改用 JSON 里的 `id` 字段会让变换落到别的图层；死 import `type RustWasmFacade` 一并删除。
- `src/react/layout/use-workspace-layout.ts`：`commit` 与 `reset` 共用 `reportSaveFailure`，同一条保存失败诊断不再两处各写一遍。
- `src/core/actions/types.ts`：`resetDesignActionsForTests()` 迭代 `[...resetHooks]` 快照，hook 在回调里退订自己不会再跳过下一个。
- `src/i18n/index.ts` 改为 `export * from './headless.js'` 并只保留 Provider 侧导出，`I18nProvider` 与 headless 入口不再各导出一次同名类型。
- `src/i18n/service.ts`：`I18N_NO_BUNDLES` 的文案改为指向包入口（`@jkin8010/canvasforge-editor/i18n` 或 `/react`），不再让使用者去猜内部源码路径。
- `experiments/rust-wasm-image-processor/scripts/build-wasm.mjs`：补上缺失的 `existsSync` import（此前 `cargo build` 之后必抛）；
  `Cargo.lock` 读取区分 `ENOENT`（显式告警后跳过版本闸门）与其他错误（照原样抛出），不再用 `.catch(() => '')` 静默吞掉。
- `experiments/rust-wasm-image-processor/vite.config.ts`：`generated/` 是 `build-wasm.mjs` 的产物、不在 `publicDir` 里，
  新增 `copy-generated-artifacts` 插件在 `closeBundle` 时复制到 `dist/generated/`，修掉构建产物里 `new URL('../generated/…', import.meta.url)` 的 404。
- `experiments/rust-wasm-image-processor/scripts/benchmark-selection.mjs`：只有产物缺失（`ERR_MODULE_NOT_FOUND` / `ENOENT`）才提示先跑构建脚本，
  语法错、依赖缺失等其它失败照原样抛出，不再一律引导重跑 `build-wasm.mjs`。
- `src/core/layers/clipping.ts`：删掉 `findClippingBaseBelow` 的死参数（`visited` 已由 `resolveClippingBase` 的 `seen` 承担），
  `src/core/layers/mask-projection.ts` 的近似零行列式夹取改用 `clamped` 常量代替嵌套三元。

## [0.3.0-alpha] - 2026-12-02

主题：动作只有一份定义——菜单、快捷键与宿主扩展都读同一张表。

### Added

- `ActionDescriptor` 契约（`id` / `labelKey` / `group` / `shortcut` / `disabledReasonKey` /
  `isEnabled` / `isChecked` / `run`）与 `ActionRegistry`：重复 ID 注册原子失败（整个批次不落地），
  未知 ID 取用直接抛错而不是返回 `undefined`。
- 17 个内置动作（`src/react/actions/builtin.ts`）：撤销/重做、全选/反选/取消选择、裁切应用/取消、
  变形开始/应用/取消、贴图开始/应用/取消、四种背景预览。禁用状态带理由键，宿主可解释置灰原因。
- `MenuBar`：Edit / Select / Image / Layer / View 五个菜单，WAI-ARIA `menubar` 键盘模型
  （左右切菜单、上下循环、Home/End、Esc 收起并回焦），禁用项与未注册动作都以可见的禁用行呈现。
- 快捷键展示与分发：`formatShortcut` 按平台输出 `⇧⌘Z` 或 `Ctrl+Shift+Z`，菜单项右侧显示；`matchesShortcut`
  让菜单栏按同一份 `ActionDescriptor.shortcut` 真正接住按键（只处理没人认领的组合，见下）。
- Host 覆盖：`WorkspaceShell` / `EditorWorkspace` 的 `showMenuBar` 与 `actionRegistry`。
- 文案：`editor.action.*` 与 `editor.menu.*` 中英双语，禁用理由逐条可解释。
- `ActionDescriptor.disabledReason`：同一动作按状态给不同理由（例如应用裁切在 Trim 编辑中提示"用错入口"、
  无草稿时提示"没草稿"），优先于静态 `disabledReasonKey`。
- `MenuBar` 的 `onActionError`：动作失败由宿主接管上报，缺省写 `console.error`；
  `MenuBar` / `APPLICATION_MENUS` / `collectMenuActionIds` 从包入口导出，宿主自建顶栏可复用同一份菜单模型。
- `src/react/actions/layer-entry.ts`：变形/贴图入口判定（`warpEntryGate` / `textureEntryGate` /
  `checkLayerEntry` / `resolveEntryLayerId`），菜单、动作注册表与图层右键菜单共用同一份，
  同时校验 capability 与可选方法，且在 render 期间不抛错。
- `MenuBar` 的快捷键分发器：Host 注入的动作只要写了 `shortcut` 就能被按到，不再只有菜单可点。

### Changed

- `runAction` 把动作的同步抛错转成 rejection：此前同步异常会绕过调用方的 `catch`，
  菜单里表现为「点了没反应」。
- 工作台默认渲染菜单栏；宿主不需要时显式传 `showMenuBar: false`。

### Fixed

- 菜单启用条件与画布/参数栏不一致：`layer.warp.cancel` / `layer.texture.cancel` 现在只在 `editing` 可用，
  `applying` 期间禁止取消，避免半提交文档；`image.crop.apply` 在 Trim 编辑中禁用。
- `select.*` 不再要求"必须先选图层"：文档级与内容级作用域可用，mask 作用域要求该图层已有蒙版资产，
  否则动作抛错而不是静默 no-op。
- 键盘与可访问性：menubar 改 roving `tabIndex`（整条只有一个 Tab 停靠点）、↑ 展开落末项、
  两个已展开菜单间左右切换不抢焦点、点外部用 `barRef.contains` 判定、背景预览整组为 `menuitemradio`、
  禁用理由除 `title` 外同时进入 `aria-label`。
- `ActionRegistry#emit` 隔离订阅方异常：某个订阅者抛错不再让 `register()` 失败或让其余订阅者收不到通知。
- 快捷键文本：命名键按平台映射（`↩` / `⎋` / 方向箭头 / `Space`），查找改用 `Map`——
  对象字面量查找会命中 `Object.prototype`，`key: 'constructor'` 会把函数源码渲染进菜单。
- 变形/贴图入口的门禁与图层右键菜单对齐：需要图片图层、processor 具备对应能力、且没有进行中的草稿；
  `applied` 之后允许重新进入；`apply` 改用参数栏同一个「有没有净变化」判定；`beginWarp()` 失败时抛错而不是静默。
- `image.crop.apply` 的门禁用 `normalizeCropRect` + 原地重合判定（原地裁切/非法矩形不再亮着），
  禁用理由按矩形派生（`crop.inPlace` / `crop.invalid`），不再复用 `cropNoticeKey`——后者只在 `applyCrop()`
  失败后才写，草稿还在时会说「没有裁切草稿」；并且不再把 Enter 声明成全局快捷键。此前每次渲染都构造
  一整套裁切补丁集（遍历全部图层），文档畸形时会在 render 期间抛错、白屏整条菜单栏。
- `select.deselect` 取消门禁（幂等操作），`select.all/invert` 改用与 `selectionCommands` 同一份
  `resolveSelectionScope` 解析（新增模块），不再自己维护一份更弱的拷贝。
- 参数栏入口提示不再"粘住"：变形/贴图的失败提示只在两边都没有进行中的草稿时占用参数栏，
  一次旧失败不会再压住之后打开的参数栏。
- 菜单栏按键与画布快捷键不再互抢：`crop-options` 的捕获阶段 Enter/Escape 会放过菜单栏内的按键；
  popover 自己显式处理回车/空格激活；Tab 关闭前把焦点还给菜单按钮；`ArrowDown` 在已展开菜单上
  能真正进入列表；整菜单禁用时复位内部焦点状态。
- 菜单缺省注册表改为每个工作台自建一份（`builtinActionRegistry` 仍是可显式共享的单例），
  `listByGroup()` 也按 revision 缓存，可以被安全地当作 `useSyncExternalStore` 快照。
- 菜单样式选择器加上 `.canvasforge-menu-bar` / `.canvasforge-menu-popover` 前缀：
  否则会被工作台通用的 `button` 规则（0,1,1）压过，菜单项变回带边框的按钮、禁用态透明度也不对；
  菜单按钮本身的 `:hover` / `[aria-expanded]` / `:focus-visible` 同样需要前缀。
- `runAction` 先校验 `isEnabled`：动作被禁用时 reject（带理由）而不是执行。它是包入口的公开 API，
  缺这一道时任何调用方都能绕过门禁触发 `image.crop.apply` 这类破坏性动作。
- 变形/贴图入口不再只看 `capabilities`：processor 声明了 `local-warp` 却没实现 `localWarp()` 时
  草稿开得出来、应用时才失败，现在在入口就拒绝；图层右键菜单与动作注册表不再各自维护判定。
- 快捷键分发不会执行两遍：内建组合由 provider 在捕获阶段 `preventDefault`，菜单栏的冒泡监听因此让开；
  文本录入控件、长按重复、禁用动作都不抢按键；嵌套工作台（Mask 弹窗）有自己的作用域，外层不越界。
- `crop-options` 的捕获阶段监听让开菜单栏里的回车/空格；Esc 只在**弹层内**让开（先收菜单，裁切框与
  Trim 草稿都保留），在菜单按钮上仍落到「取消裁切/退出 Trim」——此前菜单收起、焦点回到按钮后按 Esc
  完全没有反应，而菜单展开时又会误销毁草稿。整个处理还先比对 `isActiveEditorKeyboardScope`，
  嵌套工作台的裁切栏不会吞掉内层菜单的回车。
- 参数栏入口提示：`applied` 也算空闲，两条提示是各自独立的兄弟节点（不再要求「另一侧也空闲」，
  否则会吞掉「变形草稿开着时贴图入口失败」这条），跨会话清理只在对方 `idle`/`applied` 时执行——
  无条件清会擦掉对方 `applyFailed` 的原因；提示 8 秒后自动清空（`ENTRY_NOTICE_DISMISS_MS`），
  不再永久占住参数栏。
- 快捷键提示文字改用 CSS 变量 `--canvasforge-hint`（暗色 `#99958d`、浅色 `#666666`）：
  原 `#888` 在白底约 3.5:1，不到 WCAG AA；而 `#8a867e` 比 `--canvasforge-muted` 更深，
  悬停到 `--canvasforge-surface-2` 时只有约 3.9:1。
- 变形/贴图入口的失败理由逐个具名（`noSourceAsset` / `svgSource` / `noDimension` / `layerLocked`），
  只有后端确实未实现能力时才用笼统的「构建不支持」：把「SVG 源」也说成「构建不支持」会让人去查后端。
- 动作 `run` 不再读 `context.noticeKey` / `cropNoticeKey` 报错（那是 run 之前那次 render 的快照，永远是旧值），
  失败一律抛 `actionFailed`，真实原因由参数栏显示；`beginWarp()` 返回 false 时也不再静默。
- 文本录入判定抽到 `src/react/editor/text-entry.ts`（`isTextEntryTarget` / `isEditableTarget`），
  provider、菜单栏快捷键分发共用一份：原先两处各写一份，菜单栏漏了 `number` / `password`。
- 快捷键分发不再要求必须带修饰键：`F2`、`Shift+Delete` 这类写在菜单上的组合此前只显示、按不动；
  并修好两处误判——mac 上 `⌥` 会把 `event.key` 改写成 `Ω`（现按 `event.code` 比较物理键位），
  以及 `mod` 命中时拒绝另一平台修饰键（`⌃⌘Z` 不再被当成 `⌘Z` 执行）。
- 菜单项补 `aria-keyshortcuts`（ARIA 键名，`formatAriaShortcut`）：读屏用户此前拿不到快捷键信息。
- 菜单按钮上的回车/空格改为由 bar 显式处理并 `stopPropagation`：否则画布的空格平移会抢键，
  原生 `click` 还会二次触发。
- 快捷键分发的作用域守卫改用 `isActiveEditorKeyboardScope`（此前只看 DOM 焦点）：蒙版弹窗的
  Save/Discard 挂在外层 DOM 上，焦点在 body 时会误派发；两个工作台都无焦点时也不会各执行一次。
- 菜单按钮 `:hover` / `[aria-expanded]` 选择器提到 (0,4,0)：通用 `button:hover:not(:disabled)` 是 (0,3,1)，
  原先浅色主题下悬停会变成深底浅字（约 1.3:1）；菜单项补 `cursor: default`（桌面菜单不是按钮）。

### Docs

- `docs/02-information-architecture/menu.md` 从「待研究」改写为已实现状态，含动作语义、键盘模型与未实现清单。
- `ROADMAP.md` 标记 0.2.0 已发布、新增 0.3.0 能力表，并把剩余缺口排到 0.4.0。

## [0.2.0-alpha] - 2026-12-01

主题：编辑历史从"能撤销"变成"能看清、能跳转、能合并"。

> 发布说明：0.2.0-alpha 合入 `dev` 后未单独发布到 npm，与 0.3.0-alpha 一并发布；
> npm 上的版本序列是 `0.1.2-alpha → 0.3.0-alpha`，本条目保留其变更记录。

### Added

- `Command.mergeKey` 与 `TransactionOptions.mergeKey`：同一合并键的连续编辑在
  `DEFAULT_HISTORY_MERGE_WINDOW_MS`（800ms）窗口内合并为一条 History Entry。合并要求
  kind/source 相同、revision 连续，且中间没有撤销或新分支，否则自动断开。
- `HistoryState.entries` 改为携带 `HistoryEntrySummary`（`label`、`kind`、`source`、
  `affectedLayerIds`、`mergeCount`），并包含已撤销项；`currentIndex` 之后的即已撤销。
- `CommandManager.jumpTo(index)`、`TransactionManager.jumpTo(index)` 与 React
  `jumpToHistory(index)`：跳到任意历史位置（`-1` 为初始状态），逐条倒带/重放；
  越界、非整数或事务未提交时显式报错而不是静默失败。
- History Panel（插件 `canvasforge.builtin.history-panel`，面板 `canvasforge.builtin.history`）：
  完整时间线、当前项 `aria-current`、已撤销项降对比度但仍可点击回放、合并次数徽标。
- 连续 Transform 手势自动合并：手势期间以 `transform:<mode>:<sortedLayerIds>` 作为合并键。
- 文案：`panel.canvasforge.builtin.history.*` 中英双语。

### Changed

- `HistoryManager` 可注入 `{ now, mergeWindowMs }`；`TransactionManager` 与
  `CommandManager` 接受外部 `HistoryManager`（测试用它钉住时钟与窗口）。默认行为不变。

### Docs

- 新增 `ROADMAP.md`，把文档里的「尚未实现」清单收敛成版本级计划。
- 更新 `docs/04-editor-architecture/{command,react-workspace,overview}.md` 与
  `docs/03-interaction/history.md` 的实现清单（History Panel、合并窗口、跳转语义）。

## [0.1.2-alpha] - 2026-12-01

将 npm 包默认 README 切换为英文，并提供 `README.zh-CN.md` 中文入口。

## [0.1.1-alpha] - 2026-12-01

发布流程与 npm Trusted Publishing 对齐，补齐 `release.yml`、环境绑定和当前版本元数据；功能基线沿用 0.1.0-alpha。

## [0.1.0-alpha] - 2026-12-01

首个公开 alpha 基线。仓库从零建立独立 Git 历史，版本号自此重新编号。

### Added

- 引擎无关的 Canonical Document（`EditorDocument`）与版本化 JSON Project Reader/Writer。
- Typed Service Token 与 Core Plugin Lifecycle；Engine Contract 与共享 Contract Test Suite。
- Leafer 渲染适配器（`@jkin8010/canvasforge-editor/engine-leafer`），Playground 默认入口。
- 旧版画布文档 Importer。
- CommandManager、Undo/Redo 与键盘快捷键。
- React Workspace、Editor Session、布局持久化；Selection、Move、Text、Rectangle、Ellipse。
- 图层面板与属性面板；Dock 缩放、折叠、浅色主题与 Vite Playground。
- 多文档管理与切换基础。
- 独立 Raster/Vector Mask、Mask Group、Channels 与 Mask Brush 基线。
- Rust/WASM Processor：Mask 与边缘精修、纯色键、Guided Matting、去色基础。
- `.mopng` 项目容器（ZIP 兼容）打包/解包，含流式与 OPFS 写入路径。
- Editor Agent Bridge v1：类型化 wire 契约、请求校验、动态 Capability Registry 与结果投影。
- MCP 服务端：六个工具，全部写操作按 `expectedRevision` 校验，路径经工作区守卫。
- APNG/GIF/WebP 导出与 PNG 元数据读写。

### Notes

- alpha 阶段 API 仍可能按 semver 预发布规则调整；破坏性变更只会在 minor 提级时发生。

[0.4.2-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.4.2-alpha
[0.4.1-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.4.1-alpha
[0.4.0-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.4.0-alpha
[0.3.1-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.3.1-alpha
[0.3.0-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.3.0-alpha
[0.2.0-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.2.0-alpha
[0.1.0-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.0-alpha
[0.1.2-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.2-alpha
[0.1.1-alpha]: https://github.com/jkin8010/canvasforge-editor/releases/tag/v0.1.1-alpha
