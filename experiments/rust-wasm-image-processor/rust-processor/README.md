# canvasforge Rust/WASM Image Processor Core

这是 canvasforge 自有的处理边界核心，不是任何上游编辑器 UI 的复制品。

协议版本：`canvasforge.rust.wasm.processor.v1`

核心只暴露 JSON DTO、RGBA8 字节和结构化错误，不暴露 Canvas、Leafer、WebGPU 或上游引擎的原生对象。浏览器交互由 LeaferJS 完成，Rust 处理在操作提交或导出阶段执行。

## 当前 crate 状态

当前单 crate facade 先隔离了成熟的上游图像导入/导出和 CPU 合成实现。上游依赖固定 commit，并且只允许存在于此目录；它们不会进入 `src/processor` 的 canvasforge 类型和协议。

目标 workspace 会按以下职责拆分：

- `canvasforge-image-core`：像素、Alpha、颜色、ROI；
- `canvasforge-image-codecs`：编解码；
- `canvasforge-image-ops`：Mask、羽化、合成、滤镜和笔刷；
- `canvasforge-image-processor`：操作协议、能力和调度；
- `canvasforge-image-wasm`：最薄的 wasm-bindgen 导出层；
- `canvasforge-image-compat`：迁移期的上游兼容实现。

因此可以参考上游的 crate 分包方式，但不把上游 crate 名称、Document 或命令 ID 变成 canvasforge 的长期公共 API。
