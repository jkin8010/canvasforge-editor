# Menu 信息架构

- 状态：已实现（0.3.0-alpha；Command Palette 仍未实现）
- 最后代码核对：2026-12-02（`src/react/actions/*`、`src/react/workspace/menu-bar.tsx`、`tests/react/menu-*.test.*`）
- 事实来源：`src/react/actions/{types,registry,shortcut,builtin}.ts`、`src/react/workspace/{menu-model,menu-bar}.ts(x)`

## 目标

定义全局 Command、Context Command、Tool Option、Shortcut、Command Palette 与 Agent Entry 之间的职责，避免同一操作在多处形成不一致语义。

## 已落地

### 统一 Action Registry

`ActionDescriptor` 是动作的唯一描述（`id` / `labelKey` / `group` / `shortcut` / `disabledReasonKey` / `isEnabled` / `isChecked` / `run`），
由 `ActionRegistry` 持有：

- 重复 ID 直接抛 `Action "<id>" is already registered`，不静默覆盖；
- `registerAll` 先整批校验再写入，失败时注册表停在原状态；
- `get` 未知 ID 抛错，调用方要么先 `has()`，要么就看到明确失败；
- `subscribe` 用于 Host 动态替换动作后重渲染。

`runAction` 把同步/异步结果统一成 `Promise`，同步 `throw` 也转成 rejected promise——否则它会绕过调用方的 `catch`。

### Application Menu

`APPLICATION_MENUS` 定义五个菜单：Edit、Select、Image、Layer、View。约束有两条，且都有测试守着：

1. 每个动作只出现在一个菜单里，且菜单 id 必须等于动作的 `group`（信息架构约束，不是渲染细节）；
2. 已注册的内置动作不允许没有菜单入口（没有孤儿动作）。

`MenuBar` 直接读 `EditorContextValue`：菜单里的「撤销」与快捷键走到的是同一个方法，不存在"菜单能撤、快捷键撤不动"。
Host 可用 `actionRegistry` / `showMenuBar` 覆盖或隐藏菜单。

**没有 File 菜单。** 新建/打开/保存属于 Host 的文档生命周期，编辑器不重复定义；
测试 `tests/react/editor-workspace.test.tsx` 断言默认渲染里不存在 `File`。

### 键盘与可访问性

按 WAI-ARIA menubar 惯例：

- 顶层：←/→ 轮转、Home/End 到首尾、↑/↓ 或回车/空格展开；
- 弹层内：↑/↓ 循环（跳过禁用项）、Home/End、←/→ 切换菜单、Esc 收起并把焦点还给菜单按钮、Tab 收起；
- 展开时焦点自动落到第一个可用项；
- `role="none"` 包裹层不打断 `menubar > menuitem` 归属，弹层用 `aria-controls` / `aria-labelledby` 与按钮关联；
- 单选类动作（背景预览）用 `menuitemradio` + `aria-checked`。

快捷键文本按平台格式化：macOS 为 `⇧⌘Z`，其他平台为 `Ctrl+Shift+Z`（`formatShortcut`）。

### 禁用与缺口

灰掉的项必须能解释为什么点不动（`docs/04-editor-architecture/gap-handling-policy.md`）：每个内置动作都带 `disabledReasonKey`，
渲染为 `title`。注册表里缺某个动作时，菜单保留该行、禁用、并显示 `editor.menu.reason.unregistered`（带动作 id），
而不是静默消失——菜单里有洞比缺一行更难查。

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
| `tests/react/action-registry.test.ts` | 唯一 ID、原子批量、订阅、`runAction` 同步异常归一 |
| `tests/react/menu-model.test.ts` | 菜单顺序、动作唯一归属、无孤儿动作、分隔符不入列 |
| `tests/react/menu-bar.test.tsx` | 展开/收起、禁用理由、执行、快捷键文本、Esc 回焦、←/→ 切换、↓ 进入、radio 勾选、未注册项、失败上报 |
| `tests/react/menu-i18n.test.ts` | 每个菜单与动作的 `labelKey` / `disabledReasonKey` 在 zh-CN 与 en-US 都能解析 |
| `tests/react/editor-workspace.test.tsx` | 默认渲染菜单栏、无 File 菜单、`showMenuBar: false` 时隐藏 |