import type { AssetResult, ImageProcessor, ProcessorCapability, ProcessorSource } from '../../../processor/index.js'
import { normalizeMaskFilterAmount, normalizeMaskFilterRadius } from '../../../processor/mask-filter-parameters.js'

/**
 * CUT-07-MASKFILTER-01：Mask Editor 的模糊/锐化预览控制器。
 *
 * 关键契约：
 * - `begin(source)` 捕获**原始 Mask**（当前 Mask Editor 渲染出的灰度图）；
 * - 每次 `preview(...)` 都以该原始 source 调用 processor（**不在上次结果上累计**）；
 * - `cancel()` / 重新 `begin()`（换图层/文档/revision）后，旧请求迟到返回一律丢弃。
 */
export type MaskFilterKind = 'blur' | 'sharpen'

export interface MaskFilterParameters {
  readonly radiusPx: number
  readonly amount: number
}

export interface MaskFilterPreview {
  readonly kind: MaskFilterKind
  readonly radiusPx: number
  readonly amount: number
  readonly result: AssetResult
}

export type MaskFilterProcessor = Pick<ImageProcessor, 'capabilities' | 'blurMask' | 'sharpenMask'>

export function maskFilterCapability(kind: MaskFilterKind): ProcessorCapability {
  return kind === 'blur' ? 'mask-blur' : 'mask-sharpen'
}

/** 两种滤镜都需要 Rust/WASM capability 才启用 UI。 */
export function hasMaskFilterCapability(processor: MaskFilterProcessor | null | undefined): boolean {
  return Boolean(processor)
    && processor!.capabilities.has('mask-blur')
    && processor!.capabilities.has('mask-sharpen')
}

export function normalizeMaskFilterParameters(kind: MaskFilterKind, parameters: MaskFilterParameters): MaskFilterParameters {
  return {
    radiusPx: normalizeMaskFilterRadius(parameters.radiusPx),
    amount: kind === 'sharpen' ? normalizeMaskFilterAmount(parameters.amount) : 0,
  }
}

export type MaskFilterBeginResult = 'ready' | 'missing' | 'stale'

export class MaskFilterController {
  private readonly processor: MaskFilterProcessor
  private source: ProcessorSource | undefined
  private requestId = 0
  /** 目标/会话代次：`beginFrom` 读取源期间 invalidate/换目标时递增。 */
  private generation = 0

  constructor(processor: MaskFilterProcessor) {
    this.processor = processor
  }

  begin(source: ProcessorSource): void {
    this.generation += 1
    this.source = source
    this.requestId += 1
  }

  /**
   * 异步读取原始 Mask：读取期间若 `invalidate()`/重新 begin（换图层/文档/revision），
   * 返回 `'stale'` 且**不安装**旧 source（迟到结果不得成为后续预览/写回的源）。
   */
  async beginFrom(sourcePromise: Promise<ProcessorSource | undefined>): Promise<MaskFilterBeginResult> {
    const generation = ++this.generation
    const source = await sourcePromise
    if (generation !== this.generation) return 'stale'
    if (!source) return 'missing'
    this.source = source
    this.requestId += 1
    return 'ready'
  }

  /** 换图层/文档/revision 或关闭面板：丢弃在途结果且不再有 base。 */
  invalidate(): void {
    this.generation += 1
    this.requestId += 1
    this.source = undefined
  }

  cancel(): void {
    this.invalidate()
  }

  async preview(kind: MaskFilterKind, parameters: MaskFilterParameters): Promise<MaskFilterPreview | undefined> {
    const source = this.source
    if (!source) return undefined
    const normalized = normalizeMaskFilterParameters(kind, parameters)
    const requestId = ++this.requestId
    const blurMask = this.processor.blurMask
    const sharpenMask = this.processor.sharpenMask
    if (kind === 'blur' ? !blurMask : !sharpenMask) return undefined
    let result: AssetResult
    try {
      result = kind === 'blur'
        ? await blurMask!.call(this.processor, { source, radiusPx: normalized.radiusPx })
        : await sharpenMask!.call(this.processor, { source, amount: normalized.amount, radiusPx: normalized.radiusPx })
    } catch (error) {
      // 迟到 reject（取消 / 换目标 / 新预览请求）一律静默丢弃；当前请求才向上抛。
      if (requestId !== this.requestId) return undefined
      throw error
    }
    // 迟到结果（取消 / 换目标 / 新预览请求）一律不交付。
    if (requestId !== this.requestId) return undefined
    return {
      kind,
      radiusPx: normalized.radiusPx,
      amount: normalized.amount,
      result,
    }
  }
}

export type MaskFilterApplyOutcome = 'applied' | 'stale' | 'failed'

/**
 * FIX-MASKFILTER-RACE：Apply 的**写入前**守卫。
 *
 * `apply` 必须在真正写回前调用 `shouldApply()`（layers-panel 在转换完 data URL、调用
 * applyPatches 之前检查）；若期间目标/revision 改变（session 递增）则返回 false，
 * 不写回，并让本函数返回 `'stale'`（不显示错误、不触碰当前草稿）。
 */
export async function runMaskFilterApply(input: {
  readonly session: number
  readonly currentSession: () => number
  readonly apply: (shouldApply: () => boolean) => Promise<boolean>
  readonly reset: () => void
}): Promise<MaskFilterApplyOutcome> {
  const shouldApply = (): boolean => input.session === input.currentSession()
  let applied: boolean
  try {
    applied = await input.apply(shouldApply)
  } catch {
    return shouldApply() ? 'failed' : 'stale'
  }
  if (!shouldApply() || !applied) return 'stale'
  input.reset()
  return 'applied'
}
