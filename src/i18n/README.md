# Editor i18n 基础服务（I18N-01 ADR）

- 状态：已落地（I18N-01）
- 规范依据：`docs/04-editor-architecture/i18n-architecture.md` §1–§5

## 1. 决策：仓内最小服务，不引入第三方库

**背景事实（2026-10-16 实测）**：本仓 `package.json` 无任何 i18n 依赖，`node_modules/.pnpm` 里连传递依赖都没有；仓内
`./node_modules/.bin/pnpm` launcher 不存在（但全局 `pnpm`/`npm` 存在、npm registry 可达，`npm view i18next version` → 26.4.6）。
因此"不加依赖"是**流程约束**（未经批准不动 `package.json`/lockfile），而非技术上装不上。

**选择自建**的理由：

1. 硬能力由平台提供：复数用 `Intl.PluralRules`（实测 `zh-CN` 只有 `other`、`en-US` 有 `one`/`other`），数值/百分比/日期/相对时间用
   `Intl.NumberFormat` / `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat`。**这两块恰是第三方库的主要价值**，自建不需要重复实现。
2. 体积与首屏：两个基础语言包静态引入（几 KB），额外语言走 `loadLocale(locale, () => import(...))` 懒加载。
3. 依赖风险：不新增 lockfile 变更、不引入供应链评审成本。

**为何不算规范所禁的"完整翻译框架"**（§2）：本实现没有消息编译器/AST、没有 ICU 解析器、没有翻译记忆/后台、没有机器翻译、
没有远程下载与来源校验、不注册任何插件 UI。职责只有五项：查表、插值、复数选择、回退、格式化转发；对外只有
`t / plural / formatNumber / formatDate / formatRelativeTime` 五个口子（见 `types.ts` 的 `I18n`）。总规模约 350 行。

### 若日后替换为第三方库（如 i18next / react-intl）

- **唯一替换点**：`src/i18n/service.ts` 的 `createI18n()` 实现（保持 `I18n` 接口不变），以及 `src/i18n/provider.tsx` 的实例创建。
- **不需要改**的地方：全部业务组件（它们只调 `useI18n()`）、命名空间与 key（key 格式与 i18next 的点分 key 兼容）、
  `config.ts` 的默认/回退/支持列表。
- **迁移面**：`service.ts`（约 200 行）+ 单测；语言包可保留现有嵌套对象结构（或转 i18next resource JSON，机械转换）。
- 决策前置：替换需要动 `package.json`/lockfile ⇒ 按团队规则先提案。

## 2. 接口与命名空间

- 命名空间（规范 §2 原文格式）：`editor.*`（外壳/工具栏/状态栏/Toast/History/菜单/对话框/错误/快捷键/空状态）、
  `tool.<tool-id>.*`、`panel.<panel-id>.*`、`plugin.<plugin-id>.*`。内置 id 形如 `canvasforge.builtin.layers`，因此 key 形如
  `panel.canvasforge.builtin.layers.title`、`tool.canvasforge.builtin.shape.rectangle`。
- key 类型：`I18nKey` 由 `en-US` 语言包推导（点分联合类型），拼错在编译期报错；`zh-CN` 用 `MessageShape<typeof enUS>` 约束，
  少/多 key 同样编译期报错。
- 语言包是**纯数据**（嵌套对象 + 复数后缀 `.one/.other`），不接收可执行代码（规范 §3）。

## 3. Locale 解析与缺 key 策略

```
显式用户选择（偏好存储） → 宿主注入 props.locale → 浏览器 locale（navigator.language） → DEFAULT_LOCALE（config.ts 单一配置点）
```

每一步都按语言子标签回退到最近可用 bundle（`zh-Hant-HK` → `zh-Hant` → `zh` → `zh-CN`）；不支持的语言最终回退 `zh-CN`。

- 语言偏好只写 **Editor/宿主偏好**（`canvasforge.editor.locale`），**绝不**写入图像文档/`.canvasforge`/PNG 私有数据（§1）。
- 缺 key：解析链 `当前 locale → 语言子标签 → zh-CN → en-US`；**开发/测试抛 `MissingI18nKeyError`**，
  **生产回退 en-US 文案 + `onDiagnostic` 上报一次（按 key 去重）**，**绝不把裸 key 交给用户**（§2）。
- 懒加载失败：`loadLocale` 捕获后上报 `locale-load-failed` 诊断，回退到已有 bundle，不阻断启动（§3）。
- **优先级口径以规范 §2 原文为准**：显式用户选择（偏好存储）→ 宿主注入 `props.locale` → 浏览器 locale → 默认 `zh-CN`。
  即"用户的显式选择优先于宿主注入"；曾在协调记录里出现过的"props > storage"表述**已作废**，实现与注释均以此为准。
  若产品日后要求"宿主强制覆盖用户选择"，才需要在 `resolveLocale()` 里交换前两个候选（一行 + 一条单测）。

## 4. 宿主注入面

`I18nProvider`（`i18n`/`locale`/`storage`/`onDiagnostic`/`bundles`/`strict`）与 `EditorWorkspaceProps` 的新增可选 props
（`locale`/`i18n`/`onLocaleChange`）都是**纯增量**：不传任何 props 时完全按上面的规范顺序协商。

## 5. 宿主责任边界（FIX-P2-3）

Editor 只负责**语言资源与解析**，**不提供产品级语言入口**。这条边界必须显式写下来，否则"用户显式语言偏好"会在宿主侧悄悄断链。

| 归属 | 内容 |
| --- | --- |
| **Editor 提供** | ① `EditorWorkspaceProps` 的 `locale`（宿主注入，解析顺序第 2 步）/ `i18n`（共享实例）/ `onLocaleChange`（树内切换后的回调）；② 默认 locale 与回退（`config.ts` 单一配置点）；③ 解析顺序（见 §3 与 §5.1）；④ `LocalePreferenceStorage` 类型 + `createBrowserLocaleStorage()` / `createMemoryLocaleStorage()` 工厂；⑤ 缺 key / 懒加载失败的诊断出口 `I18nOptions.onDiagnostic`；⑥ 树内切换 hook `useLocaleSwitch()`。 |
| **宿主负责** | ① **用户可见的语言入口**（设置项 / 菜单 / 账号偏好）；② 该偏好的**持久化策略**（写哪里、是否随账号同步、何时清理）；③ 需要时把宿主自己的存储适配成 `LocalePreferenceStorage`。 |

**Editor 不内置产品级语言菜单**：`src/react/**` 内没有语言选择 UI。Playground 顶部的语言下拉是规范 §5 要求的**验证入口**，
它走"宿主注入"路径、**刻意不写**用户偏好 —— `tests/e2e/i18n-locale.spec.ts` 断言 `?locale=` 注入与运行时切换之后
`localStorage['canvasforge.editor.locale']` 仍为 `null`。

### 5.1 优先级（规范 §2 原文；不得写成 props 优先）

```text
用户显式选择（LocalePreferenceStorage 里的 canvasforge.editor.locale）
  > 宿主注入 props.locale
    > 浏览器 locale（navigator.language）
      > 默认 locale（DEFAULT_LOCALE = zh-CN）
```

含义：宿主**不能**用 `locale` prop 覆盖用户已经做出的显式选择。若产品确实需要"宿主强制语言"（例如企业策略），
正确做法是在宿主的存储层清理/改写信源，而不是指望 prop 优先级。

### 5.2 可直接抄的受控宿主配方

```tsx
function HostEditor({ document, engineFactory }: HostEditorProps): React.ReactNode {
  // 用户显式选择由**宿主**持有并持久化（这里示意宿主自己的后端/存储）。
  const [locale, setLocale] = useState<string>(() => readHostLocale() ?? 'zh-CN')

  return (
    <EditorWorkspace
      document={document}
      engineFactory={engineFactory}
      locale={locale}                 // 宿主注入（第 2 步；用户显式选择仍然优先）
      onLocaleChange={(next) => {     // 树内 useLocaleSwitch() 生效后的回调
        setLocale(next)
        void writeHostLocale(next)    // 持久化策略完全由宿主决定
      }}
    />
  )
}
```

两种持久化写法都受支持，按需要选一种：

1. **宿主自己持久化**（上面的写法）：宿主持有 locale 并写自己的存储；树内调用 `useLocaleSwitch()` 时 Editor 通过
   `onLocaleChange` 通知宿主，由宿主决定写不写、写哪里。
2. **交给 Editor 的存储抽象**：宿主把偏好适配成 `LocalePreferenceStorage` 并随 `i18n` 注入，`useLocaleSwitch()` 的写入
   就落在宿主提供的存储上（`EditorWorkspace` 没有单独的 `storage` prop，自定义存储经 `i18n` 实例传入）：

```tsx
const i18n = createI18n({
  storage: { read: () => hostSettings.get('locale'), write: (locale) => hostSettings.set('locale', locale) },
  onDiagnostic: (diagnostic) => logger.warn(diagnostic),   // 缺 key / 懒加载失败都从这里出去
})

<EditorWorkspace document={document} engineFactory={engineFactory} i18n={i18n} />
```

> **若宿主完全不要 Editor 写任何存储**：不要调用 `useLocaleSwitch()`，改用第 1 种受控写法 —— Editor 只在宿主改变
> `locale` prop 时切换显示语言，**自己一个字节都不写**。这也是 Playground 验证入口的做法。

### 5.3 契约测试

`tests/i18n/host-locale-contract.test.tsx` 钉住这条边界：

- 宿主 `locale` 与宿主 `storage`（其中已有显式选择）冲突时，**storage 胜出**（用户显式选择优先于宿主注入）；
- `onLocaleChange` 在树内切换时**被调用一次**，参数是**解析后**的 locale（可能是语言子标签回退的结果）；
- 宿主不传 `storage` 时回落到浏览器 `localStorage`，且一次切换**只写 `canvasforge.editor.locale` 这一个 key**（不触碰文档数据）。

### 5.4 挂载期间 Editor 同步 `<html lang>`（FIX-A11Y-01）

读屏按 `document.documentElement.lang` 选择朗读语言，因此 Provider 在 locale 生效处把它同步为**解析后**的 locale
（规范 §2「无障碍标签必须跟随 locale 更新」）：初始挂载、运行时切换、切回都即时更新，且**不重载页面、不重置**
文档/工具/History/未提交草稿。实现位于 `I18nProvider`，所以产品 `EditorWorkspace` 与 Playground 同时受益，且不硬编码任何语言。

- 卸载时**只在值仍是我们写的那个**时还原宿主原本的 `lang`（嵌套 Provider——EditorWorkspace + Mask Editor 子会话——共享同一
  locale，重复写入幂等，不会互抢）；
- 宿主若自己管理 `<html lang>`，把 Editor 的挂载/卸载当作写入边界即可；
- `index.html` 的静态 `lang` 保留为兜底（脚本执行前/无 JS 场景）；
- `dir` / RTL **不在**当前范围（规范 §I18N-03 才要求）。

## 6. CI 门禁

`tests/i18n/**`：语言包 key 完整性、插值参数一致性、缺 key 严格/回退两种模式、懒加载失败回退、来源硬编码文案扫描
（允许列表必须带原因）、以及默认 locale 是单一配置点的断言。
