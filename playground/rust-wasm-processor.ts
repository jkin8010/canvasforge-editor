/**
 * Playground 的 Rust/WASM 处理器入口。
 *
 * 这里曾经自带一份 311 行的 backend 副本（含自己的 worker client 与旧 loader）。
 * 后果是所有新能力（16 位解码、GIF 导出、文档渲染）都只能先在 src 实现、
 * 再"记得"同步一份到这里——实际上没人记得，于是 playground 永远落后，
 * 且基于它的 UI 验证对新能力一律不成立。
 *
 * 现在只保留两件事：
 * 1. URL 解析（playground 的 wasm 产物由 publicDir 直接服务）；
 * 2. 状态追踪包装（实验室底栏要看真实请求 / 成功 / 失败）。
 *
 * 渲染、编码、能力集全部来自 src，改动只写一处。
 */

import { RustWasmImageProcessor, inspectPngWithRust, type ImageProcessor } from '../src/processor/index.js'
import { createRustWasmProcessingBackend } from '../src/processor/rust-wasm/processor.js'
import {
  getProcessorFailureInjection,
  installProcessorFailureInjectionGlobal,
} from './processor-failure-injection.js'
import {
  createProcessorStatusTracker,
  wrapBackendWithStatus,
  type ProcessorStatusTracker,
} from './processor-status.js'

// 失败注入缝：只在 playground 装全局句柄，生产不引入。
installProcessorFailureInjectionGlobal()

/** wasm 产物由 playground 的 publicDir 直接服务（见 vite.config.ts）。 */
function resolveWasmUrl(): string {
  return new URL('/rust_wasm_processor_bg.wasm', window.location.origin).href
}

function resolveJsUrl(): string {
  return new URL('/rust_wasm_processor.js', window.location.origin).href
}

export function createRustWasmProcessor(
  tracker: ProcessorStatusTracker = createProcessorStatusTracker(),
): ImageProcessor {
  const backend = createRustWasmProcessingBackend({
    wasmUrl: resolveWasmUrl(),
    jsUrl: resolveJsUrl(),
  })
  return new RustWasmImageProcessor(wrapBackendWithStatus(backend, tracker), {
    failureInjection: getProcessorFailureInjection(),
  })
}

export { inspectPngWithRust }
