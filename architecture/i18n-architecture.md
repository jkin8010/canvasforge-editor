<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/i18n-architecture/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/i18n-architecture.md -->

# Editor 国际化（i18n）架构与验收

- 更新：2026-10-16
- 范围：Editor 产品自身所有交互界面文案及可扩展语言包；不规定宿主产品/账号服务的本地化实现。

## 1. 产品要求

- 所有用户可见的 Editor UI 文案必须经过 i18n：工具/属性、菜单、面板、按钮、空状态、校验与错误提示、Toast、确认/取消对话框、快捷键说明、无障碍名称、加载/失败/空结果状态和 Playground 验收入口。不得新增长期硬编码的人类语言字符串。
- 初始语言包至少提供简体中文 `zh-CN` 与英文 `en-US`。默认语言遵循项目既有“简体中文”约定；之后可通过新增 locale bundle 扩展，不修改业务组件。
- 语言选择作为 Editor/宿主偏好持久化，不写入图像文档、`.mopng`、PNG/APNG 私有数据，也不影响跨客户端打开工程。
- 语言切换无需重载页面；切换时工具状态、文档、画布、History、活动任务和未提交草稿保持不变。

## 2. 架构边界

```text
Host locale preference / user override
                 ↓
Editor I18n service (locale negotiation, fallback, formatters)
       ├── built-in locale bundles (zh-CN, en-US)
       ├── Editor core/react plugin namespaces
       └── lazy locale loading for additional languages
                 ↓
React UI / canvas overlays / accessibility / Playground
```

- I18n 属于 React/Host 表现层，不进入 Rust Core、图像文档模型或 Processor ABI。像素算法、文件格式及导出的图像内容不得因 UI locale 改变。
- 建立单一服务/Provider 和类型化 `t(key, params)` / `formatNumber` / `formatDate` 等接口；具体库在实现卡中对 React 并发兼容、体积、懒加载和 plural support 做简短 ADR 选择，不自建完整翻译框架。
- Locale 解析顺序：显式用户选择 → 宿主注入 locale → 浏览器 locale → 项目默认 `zh-CN`。不支持的 locale 按语言子标签回退，再回退 `zh-CN`；缺失 key 在开发/测试报错，生产可回退到 `en-US` 并上报诊断，不显示裸 key。
- 统一采用稳定命名空间：`editor.*`、`tool.<tool-id>.*`、`panel.<panel-id>.*`、`plugin.<plugin-id>.*`。插件可注册/懒加载自己的 locale bundle，不能覆盖核心命名空间；卸载插件应释放其资源，不影响 Editor 核心语言。
- 文案支持插值、复数、上下文变体和富文本安全边界；数量、百分比、尺寸和日期按 locale 格式化。快捷键符号、文件扩展名、颜色值、图层/文档用户内容等非翻译数据不经过翻译。
- 入口分两层：`src/i18n/index.ts`（包内 `./i18n` 之外，由 `./react` 间接带出）包含 React `I18nProvider`
  与 hooks；`src/i18n/headless.ts`（包内 `./i18n` 子路径）只导出 `createI18n`、类型与内建语言包，不引入
  React。CLI、MCP server、SSR 与测试用后者，避免为一个文案把 React 拉进无头进程。
- `createI18n` 在没有任何 bundle 时抛 `I18N_NO_BUNDLES`，而不是静默把界面渲染成一屏 key。
- UI locale 与图像颜色、坐标、排序/序列化和稳定错误 code 分离。Core/Processor 返回可本地化的稳定错误码和参数，UI 在展示层翻译；日志保留 code，避免依赖英文错误消息匹配。
- 图标、颜色、布局和画布手势不是文案翻译的替代品；文本变长时支持布局伸缩、截断提示和窄窗口，无障碍标签必须跟随 locale 更新。

## 3. 语言包与扩展规则

- 语言文件按 locale + namespace 分包，key 稳定且有类型/生成式 key 校验；新增 key 必须同时提供基础语言包，其他翻译可在开发中标记待翻译但不得静默显示 key。
- 新语言采用新增 bundle + 注册元数据的方式加入；工具/插件新能力需同时登记默认语言和中文、英文文案。插件自己的语言缺失时回退 Editor bundle，再回退默认语言。
- 运行时可按需加载语言和插件 bundle；加载失败可回退并给出非阻塞诊断，不能阻断编辑器启动或文档打开。
- 语言包不接收可执行代码。远程下载/用户自定义翻译包若未来需要，须另行设计来源校验、版本和安全边界；第一版只支持随应用/可信插件发布的 bundle。

## 4. 实施阶段与验收

### I18N-01：基础服务与核心 UI

选定库并记录 ADR；接入 Host locale、显式语言偏好、`zh-CN`/`en-US`、回退与格式化；迁移 Editor Workspace、工具栏、属性栏、Layers、Mask、History、菜单、对话框、错误/Toast 和快捷键帮助中的全部用户可见文案。

验收：两语言可运行时切换且文档/工具/History 草稿不重置；缺 key 检查为零；窄窗口布局通过；Playwright 在两种 locale 下覆盖核心抠图路径。

### I18N-02：插件与 Playground 扩展

给 Core/React plugin manifest 增加 locale bundle 元数据和命名空间注册/卸载；Playground 控件、场景、诊断和测试提示本地化；增加伪本地化测试模式，检查长文案溢出和遗漏硬编码。

验收：第三方/测试插件可独立增加新语言，无需改 Editor UI 源码；卸载/加载和缺翻译回退正确；伪本地化不改变编辑语义。

### I18N-03：后续语言与可访问性质量

按用户需求增加 locale；完善数字、百分比、单位、复数、日期、键盘提示和辅助技术语义。RTL 语言仅在选定目标语言需要时启动专项布局验收，不把 RTL 误当成简单翻译。

验收：每个已发布 locale 有完整性报告、术语表和人工 UI smoke test；语言包版本与插件兼容。

## 5. 工程门禁

- CI 扫描 React/Playground 中未包裹的用户可见字符串，允许列表必须带原因；测试 key 完整性、插值参数、fallback 和懒加载失败。
- 禁止用自动抓取/运行时机器翻译作为唯一生产语言包；机器翻译可作草稿，发布文案须审校。
- Playground 提供 locale 切换入口，便于用户做 E2E 验收；locale 固定可通过 URL/query 或测试 fixture 指定，但不得污染默认用户偏好。
