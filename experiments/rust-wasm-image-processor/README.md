# Rust/WASM Image Processor

这是本项目的正式 Rust/WASM 图像处理模块。前端交互和实时预览由 LeaferJS（Fabric 仅作为兼容引擎）负责，Rust/WASM 只承担栅格化、Mask 合成、滤镜以及后续高成本图像操作。

## 边界

- Canonical Document、资产和操作协议属于本项目自己的公共边界。
- LeaferJS 负责选择、拖拽、缩放、旋转、框选和每帧交互反馈。
- Rust/WASM 负责提交后的像素处理，不参与普通 Transform 的每帧渲染。
- 上游 PhotoCraft crate 目前仅被隔离在 `rust-processor` 内，作为已有编码/合成实现和验证参考；它不是本项目的产品引擎、UI 或公共类型依赖。

## 当前能力

`rust-processor` 暴露版本化 JSON/字节 ABI：

- 文档创建、导入、导出和 CPU 渲染 smoke test；
- `process_image`：栅格化和灰度处理；
- `process_mask`：alpha/luminance Mask、反相、尺寸校验和透明度合成；
- wasm-bindgen 入口和 TypeScript Bridge/Loader；
- Playground 中 `Rasterize image` / `Rasterize mask` 的提交式验证入口。

正式 Playground 地址：

```text
http://localhost:5173/?engine=leafer&runtime=wasm
```

构建 WASM：

```bash
node experiments/rust-wasm-image-processor/scripts/build-wasm.mjs
```

生成物在 `generated/`，属于构建产物，不提交到 Git。

## crate 演进

当前 facade 仍暂时调用上游 `photocraft-*` crate，以便保留已经验证过的 PNG/文档/合成路径。下一阶段会逐步拆成自有 workspace crate：

```text
canvasforge-image-core       像素、Alpha、颜色、ROI 等基础类型
canvasforge-image-codecs     PNG/JPEG/WebP 等编解码
canvasforge-image-ops        Mask、合成、羽化、滤镜、画笔操作
canvasforge-image-processor  操作协议、能力协商、任务调度
canvasforge-image-wasm       wasm-bindgen ABI
canvasforge-image-compat     可选的上游兼容层，最终可移除
```

依赖方向只能从 ABI/处理层指向 core/ops/codecs；Leafer、React 和上游 PhotoCraft 类型不得穿透到 canvasforge 公共 API。这样可以先复用成熟实现，再逐步替换为 canvasforge 自己维护的算法和 crate，而不改变前端契约。

## 验证页

```text
http://localhost:5173/experiments/rust-wasm-image-processor/?facade=wasm
```

该页面用于验证 WASM 初始化、RGBA 渲染、PNG 导入导出和结构化错误。默认不带 `facade=wasm` 时保持 facade unavailable 的边界测试。
