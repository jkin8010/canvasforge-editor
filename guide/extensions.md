<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/extensions/ · 版本 v0.4.2-alpha · 源文件 docs/guide/extensions.md -->

# 扩展：插件、动作、国际化

三种扩展点，粒度从小到大。

## 一、设计动作（最小）

`DesignActionDefinition` 是"一个可执行操作"的声明：适用条件、候选生成、执行时产出的补丁。适合加"复制为圆形头像"这类产品动作。

```ts
import { registerDesignAction, listApplicableActions } from '@jkin8010/canvasforge-editor/core'

registerDesignAction({
  id: 'brand.round-avatar',
  // 完整字段见 API 参考：DesignActionDefinition
})

const usable = listApplicableActions(selection, doc)   // 按当前选择过滤
```

`registerBuiltinDesignActions()` 装配内置集合；测试里用 `resetDesignActionsForTests()` 清空，`onDesignActionsReset` 可订阅重置事件。

## 二、核心插件（无头）

`CoreEditorPlugin` + `PluginManager` + `ServiceRegistry` + `ExtensionRegistry` 是**不依赖 React** 的扩展机制：插件通过 `PluginSetupContext` 注册服务、扩展点与清理函数。

```ts
export interface CoreEditorPlugin {
  id: string
  version: string
  dependencies?: readonly PluginDependency[]
  setup(context: PluginSetupContext): void | PluginCleanup
}
```

- `PluginDependency` 声明"我需要谁先装上"，`PluginManager` 负责顺序与缺失检测，别在 setup 里手写 `if (otherPluginLoaded)`。
- `ServiceRegistry` 是服务定位器，`ExtensionRegistry` 是按扩展点收集贡献的注册表。二者都不要当成全局状态袋——放进去的东西应当有 owner 与生命周期。
- `PluginCleanup` 是唯一正确的卸载路径：热更新、文档切换、SSR 复用水合都靠它。

> [!IMPORTANT]
> 核心插件与 React 插件是**两套**模型。核心插件管服务与命令，React 插件管 UI 注册（`registerToolPresentation` / `registerPanel` / `registerObjectSelectionProvider`）。一个产品级能力通常两者都要：核心插件给命令，React 插件给入口。

## 三、React 插件与 UI 注册

见 [`React 工作区`](./react-workspace.md#写一个插件)。补充三条约定：

1. 面板 `id` 全局唯一；覆盖内置面板就用同一个 id 注册，别新建一个"我的图层面板"。
2. `order` 只在同一 `defaultDock` 内比较；跨 dock 排序不起作用。
3. `component` 必须能承受 `PanelProps` 里的空状态（没有选中图层是常态）。

## 国际化

`@jkin8010/canvasforge-editor/i18n` 是独立入口：

```ts
import { createI18n, I18nProvider, useI18n, SUPPORTED_LOCALES } from '@jkin8010/canvasforge-editor/i18n'

const i18n = createI18n({ locale: 'zh-CN' })
```

| 符号 | 作用 |
| --- | --- |
| `createI18n({ locale? })` | 建实例，缺省走 `DEFAULT_LOCALE` |
| `I18nProvider` / `useI18n` | React 绑定 |
| `resolveLocale(input)` | 把 `?locale=`、navigator 语言等归一到受支持集合 |
| `SUPPORTED_LOCALES` / `DEFAULT_LOCALE` / `FALLBACK_LOCALE` | 支持列表与两级回退 |
| `BASE_LOCALE_BUNDLES` / `enUS` / `zhCN` | 基础词条；插件的词条自己合并进来 |
| `createBrowserLocaleStorage` / `createMemoryLocaleStorage` | 偏好持久化 |
| `LOCALE_PREFERENCE_KEY` | 存储键名 |
| `MissingI18nKeyError` | 缺词条时抛的错误（不要静默回退成 key 字符串还继续跑） |

约定：插件注册的 `labelKey` / `titleKey` 指向词条键，而不是直接给中文文案。直接给文案的插件在切换语言时会留下半截英文界面。

## 版本与兼容

- 插件 `version` 是字符串，插件管理器不做 semver 求解；跨大版本请显式在 `dependencies` 里表达。
- 能力集是运行时协商，插件版本是构建期约定。两者别互相替代。
