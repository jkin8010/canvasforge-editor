<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/architecture/rust-wasm-image-processor-architecture/ · 版本 v0.4.0-alpha · 源文件 docs/04-editor-architecture/rust-wasm-image-processor-architecture.md -->

# Rust/WASM Image Processor 正式架构

- 适用分支：`codex/feature-rust-wasm-image-processor`
- 前端引擎：LeaferJS，负责实时交互、选择框、变换和预览
- 后台引擎：canvasforge Rust/WASM Image Processor，负责提交式像素处理
- PhotoCraft：仅作为迁移期实现参考与兼容依赖，不是产品路线和公共 API

## 正式职责边界

```text
LeaferJS / Host UI
  ├── pointer events、selection、transform、zoom
  ├── brush/lasso 的即时轨迹预览
  └── Canonical Document 与 Mask Revision
           ↓ operation + asset bytes
canvasforge Rust/WASM Image Processor
  ├── mask 合成、羽化、平滑、移动边缘
  ├── 通道、纯色键、去杂边
  ├── 栅格化、滤镜、导出
  └── Worker/WASM 调度与结构化错误
```

普通拖拽、旋转和缩放不应等待 Rust。交互结束后，Host 通过版本化 operation 提交需要像素计算的任务，返回新的 Asset/Mask Revision，再由 Leafer 更新预览。

## crate 分层策略

可以参考 PhotoCraft 的 workspace/crate 拆分方式，但 canvasforge 需要拥有自己的类型、协议和生命周期：

```text
crates/
  canvasforge-image-core       Pixel、Alpha、Color、Roi、尺寸和坐标
  canvasforge-image-codecs     PNG/JPEG/WebP 以及未来 PSD 输入输出
  canvasforge-image-ops        Mask、合成、羽化、画笔、滤镜、去杂边
  canvasforge-image-processor  Operation、Capability、AssetResult、任务调度
  canvasforge-image-wasm       最薄的 wasm-bindgen 导出层
  canvasforge-image-compat     迁移期适配上游实现，可逐步删除
  canvasforge-project-io       目标工程容器模块：.mopng 打包/解包、Manifest 与资源校验
```

依赖方向必须保持单向：`wasm → processor → ops/codecs → core`。Leafer、React 和上游 PhotoCraft 类型不能进入 canvasforge 公共 crate。当前 `experiments/rust-wasm-image-processor/rust-processor` 是这个 workspace 的临时合并形态；其上游依赖已经被隔离，后续按能力逐个迁移到 canvasforge crate。

Project I/O 为目标新增模块，Adapter → project-io → codecs/core，不反向依赖 UI 或 Processor 调度。PNG/APNG 权威编解码和 .mopng 文件读写为 Rust 强制边界，见 [ADR 0008](../adr/0008-rust-file-codecs.md)；现有 Canvas/JSON 入口仍需按计划迁移，不代表当前已达成。

D2 已增加 source-bound PNG 导出 ABI：调用时必须传入明确源字节，Rust 侧从该字节解码并输出 PNG，不读取 facade 的 active document。另有 PNG 导入检查 ABI，由 Rust 校验签名并完整解码取得尺寸；Playground 导入保留所选 PNG 的原始字节作为 image asset，Canvas 仅显示该资源，不负责权威文件解码/编码。当前仍通过迁移期 PhotoCraft I/O 完成写出，尚未等同于 canvasforge 自有 codec crate；元数据/未知 chunk/APNG/HDR 的无损保留和完整往返还未实现。首版只声明 PNG 输出能力；JPEG/WebP 在浏览器侧由 Squoosh（@jsquash）编码，Rust 仅作为回退。

## 迁移阶段

1. 正式化当前 JSON/字节 ABI，保持 `canvasforge.rust.wasm.processor.v1` 不变。
2. 把 `process_mask` 和 `process_image` 的纯算法移入 `canvasforge-image-ops`，先保留兼容层做编解码/合成兜底。
3. 增加 Worker 调度和取消/过期 revision 校验，避免旧结果覆盖新编辑。
4. 以一个真实宿主（原图 + AI Mask）作为首个集成目标，接入人工笔刷、羽化、边缘重算和局部 AI 合并。
5. 当 canvasforge crate 覆盖现有能力后，移除上游兼容依赖；这一步不改变 Leafer 与 Editor Contract。

当前 D2 接入进展：Playground 已将 Restore brush 的 originalSource 一路传入 Rust facade；Mask Brush 请求排队读取最新 Mask，提交前核对文档/Mask/资产引用并丢弃过期结果，失败显示在画布上；通道与图层 Processor 操作也在结果生成及事务提交前核对 documentId、目标图层、源/Mask 资产身份。AI ProposedPatch 会验证 documentId/revision、结果资产描述/ID 冲突与所选操作引用，并把相关资产加入同一可撤销事务。Processor 导出边界要求显式源字节且只接受 PNG。WASM 产物已重建，Playground 有 Rust 解码校验的 PNG 导入入口，Rust Processor 通过 Web Worker 执行并使用 jobId 关联结果；文档切换/修订会取消 pending 结果交付，避免旧结果写回。Worker 中同步 Rust 调用开始后不能从主线程协作式打断，取消目前主要丢弃结果；完整像素/元数据往返验证仍待完成。

## 验收入口

```text
http://localhost:5173/?engine=leafer&runtime=wasm
```

验证页面中的 `Rasterize image`、`Rasterize mask` 只代表处理提交入口；Leafer 仍然是前台画布和交互引擎。
