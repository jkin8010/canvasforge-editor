<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/processor/ · 版本 v0.4.1-alpha · 源文件 docs/guide/processor.md -->

# 图像处理器

像素运算在 `@jkin8010/canvasforge-editor/processor`。它是一层**客户端**：定义操作语汇、能力协商与错误分类，真正的计算由宿主托管的运行时（当前是 Rust/WASM）执行。

## 为什么分层

- 文档层不该知道"掩码是怎么算的"；
- 计算实现要能替换（WASM、Worker、未来原生插件）；
- 缺能力时给出一致的错误，而不是 `undefined is not a function`。

所以处理器客户端只做三件事：声明能力、转发操作、把运行时错误翻译成稳定的错误码。

## 能力协商

```ts
import type { ProcessorCapability } from '@jkin8010/canvasforge-editor/processor'

const caps: ReadonlySet<ProcessorCapability> = processor.capabilities
if (caps.has('guided-matting')) {
  // 只有真的支持，才渲染"智能抠图"入口
}
```

当前能力词表：

| 分组 | capability |
| --- | --- |
| 基础 | `rasterize`、`filter`、`channel`、`render-document` |
| 掩码 | `mask`、`mask-combine`、`mask-refine`、`mask-blur`、`mask-sharpen` |
| 选择 | `selection-mask`、`selection-combine`、`selection-refine` |
| 生成 | `remove-background`、`solid-key`、`decontaminate-color`、`guided-matting` |
| 变形 | `liquify`、`brush` |
| PNG | `png-trim`、`png-metadata`、`png-metadata-write`、`png16-decode` |
| APNG / GIF | `apng-info`、`apng-frames`、`apng-trim`、`apng-align`、`apng-export`、`apng-encode`、`gif-export` |
| 元数据 | `image-metadata`、`export` |

## 用处理器

```ts
import { RustWasmImageProcessor, createRustWasmProcessorBackend } from '@jkin8010/canvasforge-editor/processor'

const backend = createRustWasmProcessorBackend(host)     // host 由宿主实现，见下
const processor = new RustWasmImageProcessor(backend)

await processor.initialize()

const result = await processor.applyFilter({
  source: { blob: pngBlob, width: 1024, height: 1024, mimeType: 'image/png' },
  filter: 'brightness',
  parameters: { amount: 1.15 },
})

console.log(result.assetId, result.width, result.height)
```

常用输入形状（全部从 `/processor` 导出）：

| 操作 | 输入 |
| --- | --- |
| `rasterize` | `RasterizeInput{ source, width?, height? }` |
| `applyFilter` | `FilterInput{ source, filter, parameters? }` |
| `applyMask` | `MaskInput{ source, mask, mode: 'alpha'\|'luminance'\|'vector', inverted }` |
| `combineMasks` | `MaskCombineInput{ base, other, operation }` |
| `refineMask` | `MaskRefinementInput{ source, refinement }` |
| `export` | `ExportInput{ source, format: 'image/png'\|'image/jpeg'\|'image/webp', quality? }` |
| 抠图 | `CutoutInput{ source, parameters? }` |
| 引导抠图 | `GuidedMattingInput{ source, mask?, roi, prompts, mode?: 'trimap'\|'matte', unknownBandRadius? }` |

结果统一是 `AssetResult`：`{ assetId, blob, width, height, mimeType, sourceOperation?, metadata? }`。**没有"返回 ImageData"的路径**——处理器始终产出可直接落进 `DocumentAsset` 的东西。

## 宿主：把运行时接进来

`RustWasmProcessorBackend` 是抽象的，`createRustWasmProcessorBackend(host, options?)` 负责把宿主函数包成它：

```ts
export interface RustWasmProcessorHost {
  version: string
  export?(options: ExportInput, source: Uint8Array): Promise<Uint8Array>
  process?(
    operation: ProcessorOperation,
    source: Uint8Array,
    mask?: Uint8Array,
    originalSource?: Uint8Array,
  ): Promise<RustWasmAsset>
}
```

`RustWasmProcessorBackendOptions` 目前只有一个开关：`processCapabilities`，用来**削掉**本运行时其实不支持的能力（比如宿主只编了部分 feature 时），避免能力集撒谎。

> [!TIP]
> WASM 产物不随 npm 包发布。仓库里 `pnpm wasm:build` 会把 Rust 源码编译到 `experiments/rust-wasm-image-processor/generated/`，Playground 通过 Vite 的 `publicDir` 直接托管。你自己的应用要把 `.wasm` 与胶水 `.js` 当静态资源发出，并用 `new URL('...', document.baseURI)` 解析路径——子路径部署时根绝对路径会 404。

浏览器侧的装配门面是 `createRustWasmProcessingBackend({ wasmUrl, jsUrl })`（源码位于 `src/processor/rust-wasm/`，Playground 经由该路径使用）。它不属于公共入口导出，升级时可能调整签名。

## 作用域：并发与隔离

`RustWasmImageProcessor.forScope(scopeId)` 返回绑定到同一 `jobScopeId` 的客户端，`jobScopeId` getter 可读当前值。`sharedState` 选项让多个客户端共享底层实例状态，适合"一个 WASM 模块 + 多个文档作用域"。

预期用途：多个文档/任务并发跑同一处理器时，取消与清理按 scope 生效，而不是互相踩。

## 错误

```ts
export const PROCESSOR_ERROR_CODES = [
  'processor-unavailable',
  'operation-unsupported',
  'document-invalid',
  'target-changed',
  'mask-already-present',
  'mask-save-conflict',
  'processing-failed',
  'unknown',
] as const
```

`ImageProcessorError` 另有自己的 `code`（`'NOT_INITIALIZED'` / `'UNSUPPORTED'` / `'RUNTIME_ERROR'`，带可选 `capability`）。`ProcessorBoundaryError` 标记"错误跨过了边界"，`classifyProcessorError` 做归一化，`describeErrorChain` 展开 cause 链，`processorErrorKey` 生成去重键（同一种失败在任务列表里只应折叠成一条）。

处理策略：

| 错误 | 处理 |
| --- | --- |
| `processor-unavailable` | 降级到纯引擎路径；不要重试到天荒地老 |
| `operation-unsupported` | 能力协商漏了；修 `capabilities`，不是加重试 |
| `target-changed` / `mask-save-conflict` | 目标已被别人改过；重新取文档再算 |
| `processing-failed` | 保留输入用于复现，按任务维度上报 |

## 校验辅助

`normalizeGuidedMattingRoi` 与 `validateGuidedMattingInput` 把 ROI 与提示点收进合法域（越界 ROI 会毁掉整个抠图结果，且失败得毫无提示）。`inspectPngWithRust` 从入口直接可用，用于读 PNG 元数据而不必建处理器实例。
