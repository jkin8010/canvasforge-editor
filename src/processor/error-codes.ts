import { ImageProcessorError } from './image-processor.js'
import type { ProcessorCapability } from './types.js'

/**
 * 处理器错误的**稳定错误码**（i18n 规范 §2：Core/Processor 返回可本地化的稳定 code 与参数，
 * UI 在展示层翻译；日志保留 code，**不依赖英文消息匹配**）。
 *
 * 约束：
 * - code 集中定义、可枚举、不随文案变化；文案只存在于语言包里（`editor.processorError.*`）；
 * - 归类只看**类型化的 code**（`ImageProcessorError.code` / 后端 facade 的 `code` / 本文件的两个
 *   边界错误类），**绝不**匹配 `error.message` 的英文；
 * - 与**面板级**提示区分：例如 P2-1 的交互冲突提示
 *   `panel.canvasforge.builtin.masks.error.interactionBusy` 由面板自己带 key，不是处理器错误码。
 */
export const PROCESSOR_ERROR_CODES = [
  /** 处理器不可用/未初始化（含 WASM 模块被释放）。 */
  'processor-unavailable',
  /** 当前处理器不支持该操作（可带 `capability` 参数）。 */
  'operation-unsupported',
  /** 图像/资产无法读取或解码。 */
  'document-invalid',
  /** 处理期间图层或遮罩被改动，结果被丢弃。 */
  'target-changed',
  /** 目标状态不允许该操作（例如图层已经有遮罩）。 */
  'mask-already-present',
  /** Mask Editor 保存期间会话或目标发生变化，结果未写入。 */
  'mask-save-conflict',
  /** 处理器运行失败（Rust/WASM 返回错误）。 */
  'processing-failed',
  /** 兜底：未归类错误。 */
  'unknown',
] as const

export type ProcessorErrorCode = (typeof PROCESSOR_ERROR_CODES)[number]

/** code → i18n key 的**唯一映射点**；`operation-unsupported` 在有 capability 时用带参数的模板。 */
const PROCESSOR_ERROR_KEYS: Readonly<Record<ProcessorErrorCode, string>> = {
  'processor-unavailable': 'editor.processorError.processorUnavailable',
  'operation-unsupported': 'editor.processorError.operationUnsupported',
  'document-invalid': 'editor.processorError.documentInvalid',
  'target-changed': 'editor.processorError.targetChanged',
  'mask-already-present': 'editor.processorError.maskAlreadyPresent',
  'mask-save-conflict': 'editor.processorError.maskSaveConflict',
  'processing-failed': 'editor.processorError.processingFailed',
  unknown: 'editor.processorError.unknown',
}

/** 处理器错误码 → i18n key（带参数时选对应模板）。 */
export function processorErrorKey(code: ProcessorErrorCode, params?: Readonly<Record<string, string>>): string {
  if (code === 'operation-unsupported' && params?.capability) {
    return 'editor.processorError.operationUnsupportedCapability'
  }
  return PROCESSOR_ERROR_KEYS[code]
}

export interface ClassifiedProcessorError {
  /** 稳定错误码（日志/诊断保留它）。 */
  readonly code: ProcessorErrorCode
  /** 模板参数（值必须是非翻译数据，例如 capability 名）。 */
  readonly params?: Readonly<Record<string, string>>
  /** 原始内部消息链（含 cause），**仅**用于诊断与非主文案的次要展示。 */
  readonly detail: string
}

/**
 * 边界处的显式分类错误：UI 层的守卫（目标在处理期间变化、目标状态不允许等）用它携带稳定 code，
 * 原始英文 message 只作为诊断详情 —— 不再是用户看到的主文案。
 */
export class ProcessorBoundaryError extends Error {
  readonly code: ProcessorErrorCode
  readonly capability?: ProcessorCapability

  constructor(
    code: ProcessorErrorCode,
    message: string,
    options?: ErrorOptions & { capability?: ProcessorCapability },
  ) {
    super(message, options)
    this.name = 'ProcessorBoundaryError'
    this.code = code
    this.capability = options?.capability
  }
}

/** `ImageProcessorError.code` → 稳定错误码。 */
const IMAGE_PROCESSOR_CODES: Readonly<Record<ImageProcessorError['code'], ProcessorErrorCode>> = {
  NOT_INITIALIZED: 'processor-unavailable',
  UNSUPPORTED: 'operation-unsupported',
  RUNTIME_ERROR: 'processing-failed',
}

/** 后端 facade（Rust/WASM bridge）自带的稳定 code → 稳定错误码。 */
const BACKEND_CODES: Readonly<Record<string, ProcessorErrorCode>> = {
  DISPOSED: 'processor-unavailable',
  UNSUPPORTED_OPERATION: 'operation-unsupported',
  INVALID_DOCUMENT: 'document-invalid',
  WASM_ERROR: 'processing-failed',
}

function readCapability(error: unknown): ProcessorCapability | undefined {
  if (error instanceof ProcessorBoundaryError) return error.capability
  if (error instanceof ImageProcessorError) return error.capability
  return undefined
}

function readStringCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** 把任意抛出物归类成稳定错误码 + 参数 + 诊断详情（**不做任何英文消息匹配**）。 */
export function classifyProcessorError(error: unknown): ClassifiedProcessorError {
  const detail = describeErrorChain(error)
  const capability = readCapability(error)
  const params = capability ? { capability } : undefined

  if (error instanceof ProcessorBoundaryError) return { code: error.code, params, detail }
  if (error instanceof ImageProcessorError) return { code: IMAGE_PROCESSOR_CODES[error.code], params, detail }

  const backendCode = readStringCode(error)
  const mapped = backendCode ? BACKEND_CODES[backendCode] : undefined
  if (mapped) return { code: mapped, params, detail }

  return { code: 'unknown', params, detail }
}

/**
 * 原始内部消息链（含 `cause`），供诊断与 `<details>` 次要展示。
 * 它**不是**用户主文案：UI 只把它放在折叠的"详情"里。
 */
export function describeErrorChain(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const messages = [error.message]
  let cause: unknown = error.cause
  while (cause instanceof Error && !messages.includes(cause.message)) {
    messages.push(cause.message)
    cause = cause.cause
  }
  return messages.join(': ')
}
