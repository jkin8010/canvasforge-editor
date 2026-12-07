<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/rust-wasm-reuse-architecture/ · 版本 v0.4.2-alpha · 源文件 docs/04-editor-architecture/rust-wasm-reuse-architecture.md -->

# Rust/WASM 跨平台复用架构

- 状态：拟议开发基线
- 目标：Web 与未来客户端共享图像算法和底层模块
- 更新：2026-10-12；对齐 E1/E2/E6/E8

## 1. 分层

```text
React / Host
├── Workspace、Panel、Tool、业务工作流
└── Command、Patch、Asset、History
        ↓
Editor Core
├── EditorDocument
├── Layer / Mask / Selection
├── Transaction
└── Processor Contract
        ↓
WASM Facade（Worker） / Native FFI
        ↓
Rust Processor → Ops / Geometry / Codec / Compositor → Image Core
```

## 2. 适合迁移到 Rust 的模块

PNG/APNG 和 .mopng 文件读写是必须使用 Rust 的架构约束，非可选性能优化；见 [ADR 0008](../adr/0008-rust-file-codecs.md)。

正式 crate 命名与依赖沿用 [现有 Processor 架构](rust-wasm-image-processor-architecture.md)：`wasm/native → processor → ops/codecs → core`，本页的算法名是能力分类，不另建重复 crate 体系。

PNG/APNG 归 canvasforge-image-codecs；工程容器新增目标模块 canvasforge-project-io（正式路径待实现），提供 Manifest/容器/资源读写与标准校验，可复用 codecs/core。WASM/Native Adapter 调用该模块，Rust core 不依赖浏览器 Blob 或文件选择控件。

## 2.1 文件编解码的职责

| 类型 | Rust 职责 | Web/Native 外层职责 |
| --- | --- | --- |
| PNG/APNG | 文件解析、Chunk/CRC、元数据、解码/编码、位深/帧信息 | 传递字节、展示结构化结果和预览 |
| .mopng | 打包/解包、Manifest/版本、标准结构和资源校验、资源提取 | 文件选择/下载、文档编辑及插件私有语义 |
| 工程内 PNG 资源 | 原图读取、Mask/派生图/preview/thumbnail 编码 | 选定文档快照与资产引用 |

浏览器原生解码/Canvas 可以辅助显示与即时交互，不能取代正式导入保真解析和最终编码。toDataURL/toBlob 不能作为权威 PNG 或工程资源输出；Rust 不可用时仅降级显示，正式保存/导出显示不可用。

- 大图解码和编码；
- 8/16 位像素处理；
- HDR 色彩转换；
- Mask 和 Alpha 合成；
- 羽化、平滑、边缘移动；
- Matting 和颜色去污染；
- Depth/Normal 处理；
- 贴图几何和网格变形；
- 图层合成和导出；
- ROI、分块和 Worker 任务。

## 3. 保留在 TypeScript 的模块

- React UI；
- 图层树交互；
- 键盘和指针事件编排；
- Host API、权限和账号；
- AI 请求调度；
- 用户确认和错误提示；
- Editor Plugin 生命周期。
- 文件选择、下载和字节传输；不实现独立 PNG/APNG parser 或 .mopng ZIP 编解码。

## 4. 处理边界

实时交互不应在每个 `pointermove` 中传输完整图像：

```text
pointermove → 前端低分辨率或局部预览
pointerup    → 提交 Stroke/Command
commit       → Rust/WASM 按 ROI 高质量处理
result       → Asset Patch + History Transaction
```

## 5. ABI 要求

WASM 和 Native 都应围绕稳定的版本化语义接口实现：

- operation kind；
- source asset；
- mask asset；
- ROI；
- 参数；
- source revision；
- 输出 AssetResult；
- capability；
- 结构化错误；
- 取消和进度。

不得向 TypeScript 暴露 Rust 内部对象，也不得把 Fabric、Leafer 或 DOM 类型带入 Rust Core。

JSON + 字节 ABI 先保持 `canvasforge.rust.wasm.processor.v1`，新增兼容字段通过 schema/capability 协商；破坏性更改另升主版本。Blob 属于 Web 适配层，Native 用原生字节/缓冲；共享语义并不要求相同内存布局或 FFI 类型。

模型推理由 AI Provider 插件负责，稳定 Matting/合成算法由 Processor 负责。不同供应商的请求、Prompt 和凭据不进入 Rust Core；AI 插件可调用 Processor 做前后处理。

## 6. 客户端迁移路径

```text
Rust Core
  ├── WebAssembly：浏览器 / canvasforge-studio
  ├── C ABI / UniFFI：桌面、iOS、Android
  ├── Tauri：桌面端
  └── Native batch：服务端或离线批处理
```

先稳定纯 Rust 算法和测试，再增加客户端 Adapter。客户端不应复制一套相同算法。

Native 编译与单测从 E1 开始，E8 是实际客户端适配，不是第一次验证可原生编译。当前 RGBA8 算法与目标 u16/f32 分开声明能力；高精度数据描述先定义，算法按 E6 推进。

## 7. 质量门槛

- WASM/Native 的解码像素 golden tests 一致或符合明确浮点容差，PNG 压缩字节无需相同；基础 Canvas fallback 只对其声明支持的能力比较；
- 算法版本可追踪；
- 输入 revision 过期时拒绝写回；
- 大图任务可取消；
- 内存预算可测量；
- 编解码失败返回结构化错误；
- PNG/APNG/.mopng 正式导入导出经过 Rust，Native/WASM 对固定文件的像素、元数据和工程结构一致；
- Rust Core 不依赖 UI 和业务服务。

Worker/取消/ROI/分块是目标能力，当前 Promise 调用不自动满足后台运行。性能用固定设备、尺寸、P95 和峰值内存验收，具体阈值在基线测量后冻结。
