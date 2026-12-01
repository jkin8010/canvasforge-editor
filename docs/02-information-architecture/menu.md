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
- `list()` 返回稳定引用、变更时递增 `revision`：`useSyncExternalStore` 的快照必须是稳定值。
- `disabledReason` 用于"同一动作在不同状态下理由不同"（例如应用裁切：Trim 编辑中是"用错入口"、无草稿时是"没草稿"），优先于静态 `disabledReasonKey`。

`runAction` 把同步/异步结果统一成 `Promise`，同步 `throw` 也转成 rejected promise——否则它会绕过调用方的 `catch`。

`builtinActionRegistry` 是**全进程共享的可变单例**：任何 `register` 都会改变所有工作台（含 Mask 弹窗里内嵌的那个）。
需要独立动作集时用 `createActionRegistry(createBuiltinActions())` 并通过 `actionRegistry` 注入。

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
| `layer.warp.cancel` / `layer.texture.cancel` | `status === 'editing'` | `applying` 期间取消会留下半提交文档（面板一直禁用） |
| `image.crop.apply` | `cropFrame !== null && !trimEditing` | Trim 模式下的 `cropFrame` 是元数据草稿，执行裁切是破坏性且语义相反 |
| `select.*` | 文档级/内容级作用域始终可用，mask 作用域要求该图层已有蒙版资产 | `editTarget === null` 就是文档级作用域，早先按"必须有图层"门禁会让菜单灰而快捷键可用 |

Mask Editor 弹窗内嵌的 `EditorWorkspace` 传 `showMenuBar={false}`：子文档没有文档级菜单动作。

**没有 File 菜单。** 新建/打开/保存属于 Host 的文档生命周期，编辑器不重复定义；
测试 `tests/react/editor-workspace.test.tsx` 断言默认渲染里不存在 `File`。

### 键盘与可访问性

按 WAI-ARIA menubar 惯例：

- 顶层：←/→ 轮转、Home/End 到首尾、↑/↓ 或回车/空格展开；
- 整条 menubar 只有一个 Tab 停靠点（roving `tabIndex`）：活动项为 0，其余为 -1；
- 弹层内：↑/↓ 循环（跳过禁用项）、Home/End、←/→ 切换菜单、Esc 收起并把焦点还给菜单按钮、Tab 收起；
- 从关闭状态打开时焦点落到第一个可用项；↑ 打开则落到最后一个。在两个已展开菜单间左右切换时，
  焦点留在顶部按钮上（列表不抢焦点）；
- 点外部关闭用捕获阶段的 `pointerdown`，并用 `barRef.contains(target)` 判断"是否本 bar"——
  `closest('.canvasforge-menu-bar')` 会把别的工作台也算成内部；
- `role="none"` 包裹层不打断 `menubar > menuitem` 归属，弹层用 `aria-controls` / `aria-labelledby` 与按钮关联；
- 单选类动作（背景预览）整组都是 `menuitemradio` + `aria-checked`（未选中项为 `false`）；
  禁用项除 `title` 外把理由并进 `aria-label`（原生 `disabled` 的部分 AT 不朗读 `title`）。

快捷键文本按平台格式化：macOS 为 `⇧⌘Z`、`↩` / `⎋` / `↑↓←→` 等命名键用系统符号，其他平台为 `Ctrl+Shift+Z`（`formatShortcut`）。
平台探测只读 `navigator.userAgent`；SSR 调用方应显式传 `platform`，否则服务端与浏览器文本不一致会触发水合告警。

### 禁用与缺口

灰掉的项必须能解释为什么点不动（`docs/04-editor-architecture/gap-handling-policy.md`）：每个内置动作都带 `disabledReasonKey`
（需要按状态区分时用 `disabledReason`），渲染为 `title` 并同时进入 `aria-label`。
注册表里缺某个动作时，菜单保留该行、禁用、并显示 `editor.menu.reason.unregistered`（带动作 id），
而不是静默消失——菜单里有洞比缺一行更难查。找不到目标时动作抛错（走 `onActionError`），
不留下"点了没反应"的静默 no-op。

## 尚未实现

- **Command Palette**：动作已经可用同一份 registry 驱动，但还没有唤起入口、模糊搜索与最近使用排序。
- **快捷键分发走 registry**：`editor-provider.tsx` 的 Ctrl+Z / Ctrl+Shift+Z / Delete 仍直接调用 context 方法。
  语义与菜单一致（同一方法），但键位表尚未由 `ActionDescriptor.shortcut` 派生，因此两处键位需要同步维护。
- **完整产品菜单**：Filter 等成群动作要等对应能力落地后再进菜单；为空菜单预留条目会让用户点到"不可用的产品"。
- **Context Menu 归并**：图层右键菜单仍是独立实现，尚未接入 registry。

## 待研究

- File、Image、Layer、Select、Filter、View 的传统分组是否长期匹配 CanvasForge 的任务模型？
- 低频专业能力如何保持可发现，而不增加 Workspace 常驻复杂度？
- AI Intent 是独立入口、所有 Menu 的替代入口，还是互补入口？

## 验证

| 用例 | 覆盖 |
| --- | --- |
| `tests/react/action-registry.test.ts` | 唯一 ID、原子批量、订阅、订阅方异常隔离、`list()` 稳定引用、`runAction` 同步异常归一 |
| `tests/react/menu-model.test.ts` | 菜单顺序、动作唯一归属、无孤儿动作、分隔符不入列 |
| `tests/react/menu-bar.test.tsx` | 展开/收起、禁用理由（含 Trim）、执行、快捷键文本、Esc 回焦、←/→ 切换、↑↓ 进入与首末项、roving tabIndex、弹层内循环/Home/End/Tab、点外部关闭、radio 勾选、未注册项、失败上报 |
| `tests/react/builtin-actions.test.ts` | cancel 在 applying 期间禁用、Trim 期间不执行裁切、选区门禁按作用域 | 
| `tests/react/shortcut.test.ts` | mac 符号顺序与命名键、非 mac 加号形式、平台探测回落 |
| `tests/react/menu-i18n.test.ts` | 每个菜单与动作的 `labelKey` / `disabledReasonKey` 在 zh-CN 与 en-US 都能解析 |
| `tests/react/editor-workspace.test.tsx` | 默认渲染菜单栏、无 File 菜单、`showMenuBar: false` 时隐藏 |