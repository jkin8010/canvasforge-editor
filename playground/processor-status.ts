import type { ImageProcessor, RustWasmProcessorBackend } from '../src/processor/index.js'
import type { ExportInput } from '../src/processor/types.js'

/**
 * FIX-LAB-01（F3）：实验室底栏的"运行时状态"必须与**事实**一致。
 *
 * 病根不是文案，而是状态机：`playground-lab.tsx` 原先直接用 `?runtime=` 这一**配置值**当状态，
 * 于是 `?runtime=wasm` 永远显示 `Runtime: Rust/WASM requested · loading or unavailable` ——
 * 即使同一会话里 Rust 处理器已经成功产出过 `image/png`。
 *
 * 现在把状态拆成两个来源：
 *  - **配置**（`?runtime=`）：`ready`（浏览器预览）/ `wasm`（已请求处理器）/ `unavailable`；
 *  - **事实**（本文件的追踪器）：处理器是否真的成功完成过一次操作。
 *
 * 三态与文案的对应（`editor.playground.runtime.*`，zh-CN/en-US 都有）：
 *  - `wasm`        → 已请求、尚未确认（"正在载入或不可用"）——**只在确实没有成功操作时**出现；
 *  - `wasmReady`   → 已就绪（新增 key）——出现条件是"至少一次真实操作成功"；
 *  - `unavailable` → 不可用——出现条件是"处理器缺失，或至少一次操作失败且此后没有成功过"。
 *
 * 判定"已就绪"的依据刻意是**操作结果**而不是 `initialize()` 解析成功：初始化只证明
 * "worker 起来了"，只有一次真实 `process`/`export` 成功才证明处理器**真的可用**。
 */

export type ProcessorStatus = 'requested' | 'ready' | 'unavailable'

export interface ProcessorStatusTracker {
  /** 当前状态（同步可读，供 React 渲染）。 */
  readonly status: ProcessorStatus
  /** 至少成功完成过一次真实操作 ⇒ `ready`。 */
  markOperationSuccess(): void
  /** 一次真实操作失败 ⇒ `unavailable`（此后若再成功会回到 `ready`）。 */
  markOperationFailure(): void
  /** 处理器被释放/重建 ⇒ 回到"已请求、未确认"。 */
  markReset(): void
}

export function createProcessorStatusTracker(
  options: {
    /** 初始状态；处理器**根本没被创建**时传 `unavailable`（处理器缺失 ⟺ 不可用）。 */
    initial?: ProcessorStatus
    /** 状态变化回调：React 宿主用它把"操作成功"这一事实推回渲染。 */
    onChange?(status: ProcessorStatus): void
  } = {},
): ProcessorStatusTracker {
  let status: ProcessorStatus = options.initial ?? 'requested'
  const moveTo = (next: ProcessorStatus): void => {
    if (status === next) return
    status = next
    options.onChange?.(next)
  }
  return {
    get status() { return status },
    markOperationSuccess() { moveTo('ready') },
    markOperationFailure() { moveTo('unavailable') },
    markReset() { moveTo('requested') },
  }
}

/** 底栏状态：`ready` 与 `unavailable` 是 `?runtime=` 的**配置结论**，其余由追踪器决定。 */
export type PlaygroundRuntimeStatus = 'ready' | 'wasm' | 'wasmReady' | 'unavailable'

export function selectRuntimeStatus(options: {
  /** `?runtime=` 的原始配置值。 */
  requestedRuntime: 'ready' | 'unavailable' | 'wasm'
  /** 处理器是否被请求（`?runtime=wasm` 才为 true）。 */
  processorRequested: boolean
  /** 追踪器当前状态；没有处理器时为 `undefined`。 */
  processorStatus?: ProcessorStatus
}): PlaygroundRuntimeStatus {
  if (options.requestedRuntime === 'ready') return 'ready'
  if (options.requestedRuntime === 'unavailable') return 'unavailable'
  // 请求了处理器：`ready` 之外一律不是"已就绪" —— 既不能显示 wasmReady，
  // 也要把已观测到的失败如实呈现为 unavailable（而不是退回"正在载入或不可用"的模糊态）。
  if (!options.processorRequested) return 'unavailable'
  if (options.processorStatus === 'ready') return 'wasmReady'
  if (options.processorStatus === 'unavailable') return 'unavailable'
  return 'wasm'
}

/**
 * 把追踪器接到**后端**上（`process`/`export`/`initialize`），而不是接到 `ImageProcessor` facade 上：
 * 引擎会给 Mask Editor 之类的子会话发 `processor.forScope(scopeId)`，facade 的其它实例拿不到本地闭包，
 * 但它们**共用同一个后端**，所以接在后端上的观测量对全部会话都成立。
 */
export function wrapBackendWithStatus(
  backend: RustWasmProcessorBackend,
  tracker: ProcessorStatusTracker,
): RustWasmProcessorBackend {
  const wrapped: Record<string, unknown> & RustWasmProcessorBackend = {
    get version() { return backend.version },
    get capabilities() { return backend.capabilities },
    async initialize() {
      try {
        await backend.initialize?.()
      } catch (error) {
        tracker.markOperationFailure()
        throw error
      }
    },
    async process(operation) {
      try {
        const result = await backend.process(operation)
        tracker.markOperationSuccess()
        return result
      } catch (error) {
        tracker.markOperationFailure()
        throw error
      }
    },
    async export(input: ExportInput) {
      try {
        const blob = await backend.export(input)
        tracker.markOperationSuccess()
        return blob
      } catch (error) {
        tracker.markOperationFailure()
        throw error
      }
    },
    cancelPending(reason?: string) {
      backend.cancelPending?.(reason)
    },
    async dispose() {
      try {
        await backend.dispose?.()
      } finally {
        tracker.markReset()
      }
    },
  }

  // 其余能力原样透传。
  //
  // 白名单式包装的代价很隐蔽：包装对象只会带上这里写死的方法，
  // 之后后端每加一个能力（renderDocument / exportGif / decodePng16 / packProject…），
  // 都会在包装层被静默吞掉，表现是「processor 上有方法，调用却回 UNSUPPORTED_BACKEND」。
  // 所以这里把未显式包装的可选能力全部转发，追踪逻辑只作用于 process / export 两条主路径。
  for (const key of Object.keys(backend) as Array<keyof RustWasmProcessorBackend>) {
    if (key in wrapped) continue
    const value = backend[key]
    if (typeof value === 'function') {
      ;(wrapped as Record<string, unknown>)[key as string] = (value as (...args: unknown[]) => unknown).bind(backend)
    }
  }

  return wrapped
}

/**
 * 观测入口：用包好状态的后端构造 facade，调用方同时拿到追踪器。
 * `forScope`/`cancelScope` 由 `RustWasmImageProcessor` facade 自身转发到同一个后端。
 */
export function observeProcessorStatus(
  createProcessor: (backend: RustWasmProcessorBackend) => ImageProcessor,
  backend: RustWasmProcessorBackend,
  tracker: ProcessorStatusTracker = createProcessorStatusTracker(),
): { processor: ImageProcessor; tracker: ProcessorStatusTracker } {
  return { processor: createProcessor(wrapBackendWithStatus(backend, tracker)), tracker }
}
