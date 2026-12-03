<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0008-rust-file-codecs/ · 版本 v0.4.0-alpha · 源文件 docs/adr/0008-rust-file-codecs.md -->

# ADR 0008：PNG/APNG 与 .mopng 文件读写由 Rust 实现

- 状态：Accepted（架构约束，分阶段实施）
- 日期：2026-10-12
- 依据：用户明确要求 .png/.mopng 解码和编码使用 Rust，以复用到客户端。

## 决策

PNG/APNG 解析、像素解码、编码、Chunk/CRC 和元数据保真由 Rust codec 提供。.mopng 是工程容器，其解包/打包、Manifest 解析、版本识别、标准结构校验、资源读取/校验也由 Rust 提供；容器中的 PNG 预览、Mask 和派生图使用同一 Rust codec。

Web 通过 WASM Facade 调用，客户端通过 Native Adapter 调用同一 Rust crate。TypeScript 负责文件选择、字节传输、下载、UI、编辑状态和业务交互，不维护独立 PNG parser/encoder 或 ZIP 工程读写实现。

浏览器可解码图片用于显示，Canvas 可做即时预览；正式导入的保真解析和正式文件输出必须通过 Rust。不使用 Canvas toDataURL/toBlob 作为最终 PNG、工程预览或派生资源的权威编码链路。若 Rust codec 不可用，显示模式可以降级，正式保存/导出报告不可用，不能静默换成浏览器编码。

插件私有数据由 Rust 容器层按 namespace 保存/传递；其业务语义和迁移可由对应插件处理，不要求 Rust 内置每个 AI 插件的类型。现有旧 JSON reader 只作迁移兼容入口，不能作为新工程容器实现。

## 分阶段实施

- E1/D1：Codec/Project I/O 契约、纯 Rust crate 与 Native/WASM 测试边界。
- E2/D2–D3：基础 PNG 导入、派生 Mask/图像与最终 PNG 编码先闭环。
- E4/D5：Rust .mopng 容器及资源读写、结构校验和迁移。
- E5/D6：完整 Chunk/元数据保真和 PNG Trim。
- E6/D7：APNG/HDR 高级编解码，保持同一 Rust 边界。

## 验证

同一文件在 Native/WASM 的解码像素、元数据和工程结构一致；编码后可被独立解码器读取，元数据修改遵守 Chunk 规则。PNG 压缩字节无需跨构建完全一致。损坏、缺资源、版本不支持返回结构化错误；不可用时不隐式丢失元数据或位深。

详细架构见 [Rust/WASM 复用](../04-editor-architecture/rust-wasm-reuse-architecture.md) 与 [Canonical Document Model](../04-editor-architecture/document-model.md)。
