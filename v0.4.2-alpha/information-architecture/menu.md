<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/information-architecture/menu/ · 版本 v0.4.2-alpha · 源文件 docs/02-information-architecture/menu.md -->

# Menu 信息架构

- 状态：已实现（0.3.0-alpha；Command Palette 仍未实现）
- 最后代码核对：2026-12-02（`src/react/actions/*`、`src/react/workspace/menu-bar.tsx`、`tests/react/{menu,action,builtin,shortcut}*.test.*`）
- 事实来源：`src/react/actions/{types,registry,shortcut,builtin}.ts`、`src/react/workspace/{menu-model,menu-bar}.ts(x)`

## 目标

定义全局 Command、Context Command、Tool Option、Shortcut、Command Palette 与 Agent Entry 之间的职责，避免同一操作在多处形成不一致语义。

## 已落地

### 统一 Action Registry

`ActionDescriptor` 是动作的唯一描述（`id` / `labelKey` / `group` / `shortcut` / `disabledReasonKey` / `disabledReason` / `isEnabled` / `isChecked` / `run`），
由 `ActionRegistry` 持有：

- 重复 ID 直接抛 `Action "<id>" is already registered`，不静默覆盖；
- `registerAll` 先整批校验再写入，失败时注册表停在原状态；
- `get` 未知 ID 抛错，调用方要么先 `has()`，要么就看到明确失败；
- `subscribe` 用于 Host 动态替换动作后重渲染：遍历订阅者快照并逐个隔离异常，
  某个订阅方抛错不会让 `register()` 失败，也不会让其余订阅方收不到通知；
- `list()` 与 `listByGroup()` 都返回稳定引用、变更时递增 `revision`：`useSyncExternalStore` 的
  快照必须是稳定值，否则 `() => registry.listByGroup(g)` 每次渲染都给新数组，React 会无限重渲染。
- `disabledReason` 用于"同一动作在不同状态下理由不同"（例如应用裁切：Trim 编辑中是"用错入口"、无草稿时是"没草稿"），优先于静态 `disabledReasonKey`。

`runAction` 把同步/异步结果统一成 `Promise`，同步 `throw` 也转成 rejected promise——否则它会绕过调用方的 `catch`。
它同时**先校验门禁**：动作被 `isEnabled` 判为不可用时直接 reject（理由取 `disabledReason` 再退到 `disabledReasonKey`），
不会执行 `run`。`runAction` 是包入口的公开 API，而菜单、参数栏、快捷键分发都靠 `isEnabled` 拦人；
少了这一道，任何调用方都能绕过门禁直接触发 `image.crop.apply` 这类破坏性动作。

`builtinActionRegistry` 是**全进程共享的可变单例**：任何 `register` 都会改变所有工作台（含 Mask 弹窗里内嵌的那个），
而 `registerAll` 对重复 ID 抛错——Host 在 effect 里注册动作时，StrictMode/HMR 的第二次调用会直接失败。
因此 `MenuBar` 缺省**不用**这个单例，而是挂载时 `useMemo(() => createActionRegistry(createBuiltinActions()))`
自建一份；单例只是给"明确要共享一份注册表"的宿主用的便利出口。

### Application Menu

`APPLICATION_MENUS` 定义五个菜单：Edit、Select、Image、Layer、View。约束有两条，且都有测试守着：

1. 每个动作只出现在一个菜单里，且菜单 id 必须等于动作的 `group`（信息架构约束，不是渲染细节）；
2. 已注册的内置动作不允许没有菜单入口（没有孤儿动作）。

`MenuBar` 直接读 `EditorContextValue`：菜单里的「撤销」与快捷键走到的是同一个方法，不存在"菜单能撤、快捷键撤不动"。
Host 可用 `actionRegistry` / `showMenuBar` 覆盖或隐藏菜单，用 `onActionError` 接管动作失败上报（缺省写 `console.error`）；
`MenuBar` / `APPLICATION_MENUS` / `collectMenuActionIds` 都从包入口 `@jkin8010/canvasforge-editor/react` 导出，
Host 自建顶栏时能复用同一份菜单模型，而不是抄一遍。

启用门禁必须与画布/参数栏一致，三条容易写错的：

| 动作 | 门禁 | 原因 |
| --- | --- | --- |
入口失败的理由逐个具名（`editor.menu.reason.noSourceAsset` / `svgSource` / `noDimension` / `layerLocked`），只有后端未实现能力才用笼统的「构建不支持」：把「SVG 源」也说成「构建不支持」会让用户去查后端。
`run` 失败时**不读 `context.cropNoticeKey` / `noticeKey`**（那是 run 之前那次 render 的快照，永远是旧值），一律抛 `editor.menu.reason.actionFailed`，真实原因由参数栏显示。

| `layer.warp.begin` / `layer.texture.begin` | 有图片图层目标 + processor **既声明** `local-warp` / `texture-composite` **又实现了** `localWarp()` / `textureComposite()` + 没有 `editing`/`applying` 草稿 | 判定搬进了 `src/react/actions/layer-entry.ts`（`warpEntryGate` / `textureEntryGate` / `checkLayerEntry`），菜单、动作注册表与图层右键菜单共用同一份；capability 与可选方法是分开声明的，只查前者会让草稿开得出来、应用时才失败。`applied` 必须允许重新进入，否则一次成功就永久禁用 |
| `layer.warp.apply` / `layer.texture.apply` | `canApplyWarp(state)` / `hasTextureChange(state)` | 与参数栏的 `canApply` 同一个判定：没有净变化时菜单亮着、点了只返回 `false` |
| `layer.warp.cancel` / `layer.texture.cancel` | `status === 'editing'` | `applying` 期间取消会留下半提交文档（面板一直禁用） |
| `image.crop.apply` | `cropRejectionReason(context) === undefined`（`normalizeCropRect` + 原地重合判定，`!trimEditing`） | Trim 模式下 `cropFrame` 是元数据草稿；原地裁切/非法矩形同样不可用。判定**只规范化矩形**、不再跑 `createCropPatches`（补丁集会遍历全部图层，文档畸形时会在 render 期间抛错、白屏整条菜单栏）。禁用理由按矩形派生（`crop.inPlace` / `crop.invalid`），不用 `cropNoticeKey`——后者只在 `applyCrop()` 失败后才写 |
| `select.all` / `select.invert` | `resolveSelectionScope(document, editTarget) !== undefined` | 与 `selectionCommands` 内部同一个解析函数（`src/react/editor/selection-scope.ts`）：mask 作用域还要求图层是 image 且蒙版资产带宽高；入口目标用 `.find` 而非 `.some`，与 `beginWarp()` 取第一个候选的顺序一致 |
| `select.deselect` | **不设门禁** | 取消选择是幂等的，provider 的 Cmd/Ctrl+D 与 Masks 面板都不置灰 |

`image.crop.apply` **不声明 `shortcut`**：Enter 是裁切/Trim 参数栏的上下文快捷键（`crop-options` 在捕获阶段
接管它，Trim 时含义是"应用 Trim"）。把它写进共享描述符，未来的快捷键分发器就会在输入框里抢走 Enter。

Mask Editor 弹窗内嵌的 `EditorWorkspace` 传 `showMenuBar={false}`：子文档没有文档级菜单动作。

**没有 File 菜单。** 新建/打开/保存属于 Host 的文档生命周期，编辑器不重复定义；
测试 `tests/react/editor-workspace.test.tsx` 断言默认渲染里不存在 `File`。

### 键盘与可访问性

按 WAI-ARIA menubar 惯例：

- 顶层：←/→ 轮转、Home/End 到首尾、↑/↓ 或回车/空格展开；菜单按钮上的回车/空格由 bar 的 `keydown` 显式
  处理并 `stopPropagation`：画布的空格是抓手平移，不拦就被抢，且原生 `click` 会二次触发；
- 整条 menubar 只有一个 Tab 停靠点（roving `tabIndex`）：活动项为 0，其余为 -1；
- 弹层内：↑/↓ 循环（跳过禁用项）、Home/End、←/→ 切换菜单、Esc 收起并把焦点还给菜单按钮、Tab 收起；
- 从关闭状态打开时焦点落到第一个可用项；↑ 打开则落到最后一个。在两个已展开菜单间左右切换时，
  焦点留在顶部按钮上（列表不抢焦点）；此时按 ↑/↓ 会直接进入已展开列表——`setOpenMenuId` 同值时
  React 会 bail out，展开 effect 不会重跑，不能靠它送焦点；
- 菜单项上的回车/空格由 popover 显式激活：`crop-options` 的 Enter 处理装在 window 捕获阶段，
  会先 `preventDefault` 掉原生 click，菜单项的 `onClick` 就永远不会跑；`crop-options` 因此让开
  **菜单栏内的回车与空格**；Esc 只在 `[data-canvasforge-menu-popover]` 里让开（先收菜单，裁切框与 Trim
  草稿都保留），在菜单按钮上仍落到「取消裁切/退出 Trim」——菜单收起后焦点会回到按钮，全让掉的话
  键盘用户关掉菜单再按 Esc 就没反应了；整个 `onKeyDown` 还先用 `closest('[data-canvasforge-workspace-scope]')`
  比对 `isActiveEditorKeyboardScope`，嵌套工作台的裁切栏不会吞掉内层菜单的回车；
- Tab 收起前先把焦点还给菜单按钮，否则焦点落在已卸载节点上会掉回 `document.body`，
  浏览器的 Tab 要从文档开头重来；
- 点外部关闭用捕获阶段的 `pointerdown`，并用 `barRef.contains(target)` 判断"是否本 bar"——
  `closest('.canvasforge-menu-bar')` 会把别的工作台也算成内部；
- `role="none"` 包裹层不打断 `menubar > menuitem` 归属，弹层用 `aria-controls` / `aria-labelledby` 与按钮关联；
- 单选类动作（背景预览）整组都是 `menuitemradio` + `aria-checked`（未选中项为 `false`）；
  禁用项除 `title` 外把理由并进 `aria-label`（原生 `disabled` 的部分 AT 不朗读 `title`）；
- 快捷键提示文字用 `--canvasforge-hint`（暗色 `#99958d`、浅色 `#666666`）：提示不能比 `--canvasforge-muted`
  更深——悬停到 `--canvasforge-surface-2`（`#292c2f`）时 `#8a867e` 只有约 3.9:1，不到 AA；
- 菜单项按钮带 `aria-keyshortcuts`（ARIA 键名，`formatAriaShortcut`），不是只画视觉符号：读屏用户拿不到
  右侧的快捷键列，这个属性是唯一通路。

快捷键文本按平台格式化：macOS 为 `⇧⌘Z`、`↩` / `⎋` / `↑↓←→` 等命名键用系统符号，其他平台为 `Ctrl+Shift+Z`（`formatShortcut`）。
平台探测只读 `navigator.userAgent`；SSR 调用方应显式传 `platform`，否则服务端与浏览器文本不一致会触发水合告警。
命名键表用 `Map` 而不是对象字面量：后者会把 `constructor` / `toString` 这类键名查穿到 `Object.prototype`，
把函数源码渲染进菜单。

### 快捷键分发

键位只有一份来源：`ActionDescriptor.shortcut`（以及只参与分发的 `aliases`）。`EditorProvider` 在**捕获**阶段
抢先处理内建组合（画布/浏览器会吞掉 Delete、⌘A 这类按键，冒泡阶段只剩"已经被别人吃掉"的事件），
`MenuBar` 在冒泡阶段兜住宿主注入的动作。两边都用 `findShortcutAction` 找"这个组合属于谁"，再走同一个
`runAction`，因此不存在两处并行维护的键位表。

注册表也必须是同一份：缺省是 `getDefaultActionRegistry()`（就是 `builtinActionRegistry`，不再另建副本），
宿主注入时由 `EditorWorkspace` 的 `actionRegistry` 一并传给菜单栏与 `EditorProvider`。只换一边，
就会出现"菜单里没有、快捷键却能按"或反过来的分叉。共享实例是**可变**的（`register` 会生效），
所以宿主应当注入自己的工作台级注册表，而不是往共享实例里加——那样会泄漏到嵌套的 Mask 弹窗，
并在 StrictMode/HMR 重跑 effect 时撞上重复 ID。

门禁是**查找条件**而不只是执行前的判断：`findShortcutAction(..., isEnabled)` 会跳过当前不可用的候选，
第一个命中的动作保证能跑。命中之后再判禁用，会让一条先注册、暂时不可用的动作永久遮住后面同键位、
却确实可用的动作——那条键就变成"按下去什么都不做"。

`aliases` 只参与分发、不参与渲染：重做的主键位是 `⇧⌘Z`，`Ctrl+Y` 是 Windows 侧的肌肉记忆，
写成第二个动作会让菜单出现两行同样的项。菜单右侧永远只画主键位。

`MenuBar` 一侧的规则：

- `event.defaultPrevented || event.repeat` 直接返回。`editor-provider.tsx` 的全局监听在**捕获**阶段，
  且对内建组合 `preventDefault` 过；捕获先于冒泡，于是内建组合到不了这里，不会执行两遍，
  而宿主注入的动作用的是同一条通路（`matchesActionShortcut` 判定 `mod`：mac 看 `metaKey`，其余看 `ctrlKey`）；
- 不强制带修饰键：描述符命中就执行——`F2`、`Shift+Delete` 既然画在菜单上，就必须真的能按；
  裸键（`j`）与长按（`repeat`）命不中，自然落到原处；
- 文本录入控件里让开（`src/react/editor/text-entry.ts` 的 `isTextEntryTarget`），
  `⌘J` 之类的系统手势不能被抢。这个判定必须与 provider 共用同一个函数：内置 `input[type=text]` 名单会漏掉
  `number` / `password`，两处一分叉就会出现「菜单里打字被抢键」；
- Alt 会把 `event.key` 改写成别的字符（mac 上 ⌥Z 是 `Ω`）：`matchesShortcut` 在 `alt` 为真且事件带 `code` 时
  退回物理键位比较（`physicalCode`），否则 ⌥⌘Z 永远按不到；`mod` 为真时还会拒绝另一平台的修饰键
  （mac 上同时按 ⌃、其他平台同时按 ⌘ 一律不命中）；
- 作用域：`barRef.current.closest('[data-canvasforge-workspace-scope]')` 与 `document.activeElement` 所属作用域不一致时让开——
  Mask 弹窗里内嵌的第二个工作台有自己的菜单条，外层不能去改外层文档。只有 DOM 焦点比较还不够：
  先按本 bar 的 `data-canvasforge-workspace-scope` 查 `isActiveEditorKeyboardScope(id)`，为假整条让开——
  蒙版弹窗的 Save/Discard 挂在外层 DOM 上，焦点在 body 时会误派发；两个工作台都无焦点时也会各执行一次；
- 禁用动作不抢按键（不禁用则 `preventDefault`），失败走 `onActionError`，缺省 `console.error`。

`EditorProvider` 一侧的规则：

- 作用域为假、`event.defaultPrevented`、`event.repeat` 一律先返回：一次按键只出一个动作，长按不连撤；
- 文本录入里对全部动作让开，只拦 ⌘/Ctrl+D 的"添加收藏"——按按键判定，不按动作 id；
- 注册表由 `actionRegistry` prop 注入（缺省共享实例），context 快照用 `useLayoutEffect` 同步，
  否则 commit 与 effect 之间落进来的按键会按上一帧的 `history.canUndo` / `selection` 判定；
- 没有可执行动作时再看这个键被谁占着：**选区类**（`group: 'select'`）即使禁用也要 `preventDefault`
  ——⌘A 交还给浏览器就是整页文字高亮；其余按键（空历史下的 ⌘Z）让原生行为照旧；
- Delete/Backspace 兜底排在注册表之后：禁用的同键位动作不会挡住删除，
  而启用中的裸键动作（`F2`、`Shift+Delete`）先执行并 `preventDefault`。

### 参数栏的入口提示

变形/贴图进入失败时会话仍是 `idle`，只留一个 `noticeKey`；参数栏必须把它渲染出来，否则用户点完菜单
只看到「没反应」。两条提示是**两个独立兄弟节点**，各自只要求本侧空闲（`idle` 或 `applied`）：要求
「另一侧也空闲」会吞掉「变形草稿开着时贴图入口失败」这条提示，用户只看到自己正在编辑的那套参数。
`beginWarp` / `beginTexture` 的失败分支会先清掉**另一侧的** `noticeKey`，但只在对方 `idle`/`applied` 时清——
无条件清会擦掉对方 `applyFailed` 的原因。提示由 provider 在 8 秒后自动 dispatch 清空
（`ENTRY_NOTICE_DISMISS_MS`）：reducer 不会自己清 `noticeKey`，否则更老的提示会永久压住参数栏。

### 禁用与缺口

灰掉的项必须能解释为什么点不动（`docs/04-editor-architecture/gap-handling-policy.md`）：每个内置动作都带 `disabledReasonKey`
（需要按状态区分时用 `disabledReason`），渲染为 `title` 并同时进入 `aria-label`。
注册表里缺某个动作时，菜单保留该行、禁用、并显示 `editor.menu.reason.unregistered`（带动作 id），
而不是静默消失——菜单里有洞比缺一行更难查。找不到目标时动作抛错（走 `onActionError`），
不留下"点了没反应"的静默 no-op。

## 尚未实现

- **Command Palette**：动作已经可用同一份 registry 驱动，但还没有唤起入口、模糊搜索与最近使用排序。
- **两个按键仍写在 provider 里**：`Delete` / `Backspace`（删除选中图层）与 `isResizeModeShortcut`
  不是 `ActionDescriptor` 的一部分——前者要求"没有文本焦点且没有进行中的套索草稿"，后者要切的是
  本工作台的引擎模式。它们留在 provider 的捕获阶段，但已不再与任何菜单文案重复，因此没有第二张表可漂移。
- **完整产品菜单**：Filter 等成群动作要等对应能力落地后再进菜单；为空菜单预留条目会让用户点到"不可用的产品"。
- **Context Menu 归并**：图层右键菜单仍是独立实现，尚未接入 registry。

## 待研究

- File、Image、Layer、Select、Filter、View 的传统分组是否长期匹配 CanvasForge 的任务模型？
- 低频专业能力如何保持可发现，而不增加 Workspace 常驻复杂度？
- AI Intent 是独立入口、所有 Menu 的替代入口，还是互补入口？

## 验证

| 用例 | 覆盖 |
| --- | --- |
| `tests/react/action-registry.test.ts` | 唯一 ID、原子批量、订阅、订阅方异常隔离、`list()`/`listByGroup()` 稳定引用、`runAction` 同步异常归一、`runAction` 拒绝执行被禁用的动作（含 `disabledReason` 优先与兜底 message） |
| `tests/react/menu-model.test.ts` | 菜单顺序、动作唯一归属、无孤儿动作、分隔符不入列 |
| `tests/react/menu-bar.test.tsx` | 展开/收起、禁用理由（含 Trim）、执行、快捷键文本、Esc 回焦、Tab 回焦、←/→ 切换后 ↓ 进入已展开菜单、↑↓ 进入与首末项、回车/空格激活、roving tabIndex、弹层内循环/Home/End、点外部关闭、radio 勾选、未注册项、失败上报、注入动作的快捷键分发（命中/禁用/已被认领/裸键与长按/文本录入/嵌套作用域）、无修饰键组合、空格展开菜单、`aria-keyshortcuts` |
| `tests/react/builtin-actions.test.ts` | cancel 在 applying 期间禁用、Trim 期间不执行裁切、选区门禁按作用域与资产尺寸、变形/贴图入口的能力与草稿门禁、apply 需要净变化、入口失败理由逐个具名（锁定/缺源图/SVG/缺尺寸）、原地与非法矩形的裁切理由、run 失败抛通用失败而非旧提示、crop 不声明 Enter |
| `tests/react/shortcut.test.ts` | mac 符号顺序与命名键、非 mac 加号形式、平台探测回落、`matchesShortcut` 的 mod 平台映射、修饰键严格匹配、裸键不被 ⌘/Ctrl 触发、字符大小写与命名键比较、⌥ 改写字符时退回物理键位、拒绝另一平台修饰键、`formatAriaShortcut` 的 ARIA 键名 |
| `tests/react/layer-entry.test.ts` | 入口目标用 `.find` 的顺序、锁定/缺资产/SVG/缺尺寸的失败原因、变形与贴图入口同时要求 capability 与可选方法、渲染期不因文档缺字段抛错 |
| `tests/react/crop-options-keys.test.ts` | 菜单栏内的回车/空格让开（含父节点命中）、Esc 仍落到取消裁切、弹层内 Esc 让开（先收菜单）、菜单栏外的回车/空格与 `window` 目标不被吞 |
| `tests/react/menu-i18n.test.ts` | 每个菜单与动作的 `labelKey` / `disabledReasonKey` 在 zh-CN 与 en-US 都能解析 |
| `tests/react/editor-workspace.test.tsx` | 默认渲染菜单栏、无 File 菜单、`showMenuBar: false` 时隐藏 |
