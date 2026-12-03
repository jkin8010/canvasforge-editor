<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/ai-plugin-architecture/ · 版本 v0.4.1-alpha · 源文件 docs/04-editor-architecture/ai-plugin-architecture.md -->

# AI 插件与任务运行时

- 状态：目标规范，尚未完整实现
- 更新：2026-10-12
- 依赖：[当前插件机制](plugin.md)、[ADR 0004](../adr/0004-external-services-as-plugins.md)
- 交付：E1 定义契约，E3 完成最小闭环。

## 1. 稳定边界和快变能力

Editor Core 保存图层、Mask、资源、版本与事务；AI 模型、Prompt、供应商适配和工作流由可信插件提供。基础 Rust 像素算法通过 Processor 使用，模型推理通过 AI Provider 使用。模型可以调用 Rust 预处理/后处理，但 AI 请求不塞进像素运算枚举中。

沿用现有 Core Plugin 和 React Plugin 生命周期。Provider、能力、UI、Workflow 是插件贡献类型，一个插件包可以贡献多项，无需为每项建立独立 PluginManager。

```text
Host 安装可信 Core/React 插件
  → AiCapabilityRegistry（一个 Service Token，多个 Provider）
  → Job Runtime → Provider（远程 / 本地 WASM / Native）
  → 标准资源和候选编辑结果 → Preview
  → 用户接受 → 资源与 Command/Patch 原子提交 → History
```

AI 插件不能直接修改渲染原生对象。标准候选输出优先为 Mask、Depth、Normal、派生图等资源；文档修改只接受 Runtime 验证过的允许操作。

## 2. 贡献与注册

- pluginId/providerId/capabilityId 使用 namespace，重复 ID 报错。
- 单一 AiCapabilityRegistryToken 是唯一注册表服务；Provider 是注册表内部条目，支持多个模型并存。
- 能力描述包含 input/output schema version、支持 ROI、取消/进度、执行位置与尺寸/格式限制。
- Host 提供 API Client、凭据、模型配置和资源读取；可选 Provider 缺失只影响该能力。
- Core/React Contribution 按共同 pluginId 对应；React setup 当前同步，异步加载由 Host/Runtime 在 setup 外编排。

目标请求至少包含 jobId、documentId、capabilityId、providerId、源 Asset/Mask 的 id 与 revision、ROI、参数 schemaVersion 和目标图层。结果包含对应 Job/source revision、输出描述和 provenance。不能只用模型版本判断是否能写回。

## 3. 任务生命周期

```text
queued → running → preview-ready → accepted / rejected
                 ↘ failed / cancelled / stale
```

- Job 的运行成功与接受成功分别记录；失败重试用新 jobId。
- AbortSignal 用于取消；Provider 不支持物理中断时，Runtime 仍使任务失效并拒绝迟到结果。
- 启动时捕获输入 revision，接受时读取最新状态；检查 documentId、源/Mask revision、目标存在、任务有效性及允许的编辑范围。
- 全局文档 revision 可作保守检查；后续允许精确资源级冲突检测，但不能绕过相关资源校验。
- 输出资源通过格式、尺寸、引用和颜色描述验证，注册资源与修改图层必须原子提交一次 History；部分接受也不能产生悬空引用。
- 预览和拒绝不修改持久化文档。临时 URL、缓冲和预览资源在拒绝、过期、取消后释放。
- 用户确认后的局部人工修改不能被模型静默覆盖；局部重算需记录 ROI 并显式合并。

AI Job 另携带 scopeId/sessionRevision，按 [分层 History](scoped-history.md) 路由。首次 AI 抠图结果接受为主事务；精修/贴图会话中接受为子事务，退出确认才入主栈。取消/关闭子会话后结果一律失效。动画生成属于基础之后的 Workflow/Provider 贡献，输出标准帧资产，不绑定播放实现。

## 4. 动态扩展分级

| 等级 | 能力 | 阶段 |
| --- | --- | --- |
| L1 | 更改模型配置、Provider 选择，无需修改 Core | E3 基础 |
| L2 | 按需加载宿主批准的可信插件模块 | E3 基础 |
| L3 | 单插件卸载、替换、依赖检查与失败回滚 | E3 后续子项 |
| L4 | 安装任意第三方远程代码 | 暂缓，另立运行隔离设计 |

当前代码提供整体 start/stop，不能宣称已支持 L3。L3 卸载顺序：停止接收新请求 → 排空或取消任务 → 撤销注册项/预览/UI → 清理 Worker/资源 → 释放 Provider。替换失败回滚注册/配置，不重新接受旧任务结果。模型权重下载、缓存和版本选择由 Provider/Host 管理。

## 5. 工程和客户端兼容

.mopng 记录 pluginId、pluginVersion、dataSchemaVersion、provider/model 标识、参数、算法版本及源资源 revision；不记录账号凭据。已保存的标准资源独立于模型存在，缺插件时可以打开、预览和编辑这些资源，仅禁用依赖插件的重算。

未知插件 namespace 和数据原样保留。插件影响渲染的自定义对象需要保存可显示 fallback；仅保存全工程 preview 不足以保证继续分层编辑。

Web 和 Native 共享请求/结果语义；浏览器 Worker、HTTP 与 Native 模型加载适配各自运行环境。不要把 React 组件或 WASM 对象写入工程。

## 6. 验收

- Mock + 一个真实 Provider，可切换；凭据从 Host 提供。
- 取消、失败、模型缺失、切文档、删层、Undo 和迟到返回均有测试。
- 用户接受一次结果只产生一次完整事务。
- 插件缺失的工程打开与未知数据往返；Provider 替换无需更改 Core。
- L3 单独测试依赖卸载、任务排空和替换失败回滚，不能用整体 stop 测试代替。
