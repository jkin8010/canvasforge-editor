import type { ProcessorCapability, ProcessorOperation } from './types.js'

/**
 * Processor 失败/延迟注入（测试钩子）——纯实现，**依赖注入缝（方案 A）**。
 *
 * 目的：让 E2E 能稳定构造「Processor 失败」与「迟到结果」两类场景，而不是靠
 * 打桩真实 WASM 或以不确定的时序碰运气。
 *
 * 安全边界（结构保证，而不是靠运行时开关兜底）：
 * - 本模块不读任何全局标志、不安装任何全局句柄，也不存在全局单例；句柄字符串
 *   `__canvasforgeProcessorFailureInjection` 与开关 `__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__`
 *   都不属于库的 API，只存在于宿主层（E2E 的宿主是 `playground/**`）；
 * - 是否启用由**调用方**决定：调用方显式构造 `ProcessorFailureInjection` 并通过
 *   `RustWasmImageProcessor` 的构造选项 `failureInjection` 注入。不注入时处理器内部
 *   的注入路径根本不存在（`plan()` 不会被调用），因此生产宿主即使把任何"允许注入"
 *   的全局标志置为 true，也无法让库装配出规则；
 * - 库产物里没有任何"安装钩子"的函数可被调用，所以"生产构建下钩子等价于不存在"
 *   是编译期/结构事实，而不是运行时判断。
 */

/** 可被注入的作业类型：所有 Processor 操作，外加导出。 */
export type ProcessorJobKind = ProcessorOperation['kind'] | 'export'

export interface ProcessorInjectionRule {
  /** 仅匹配该操作类型；省略则匹配所有作业。 */
  readonly kind?: ProcessorJobKind
  /** 仅匹配该能力；省略则匹配所有能力。 */
  readonly capability?: ProcessorCapability
  /** 先放过 N 个匹配作业再生效，默认 0（下一个匹配作业立即生效）。 */
  readonly afterJobs?: number
  /** 在真正执行前等待的毫秒数，用于构造"迟到结果"。 */
  readonly delayMs?: number
  /** 注入的失败；省略时只延迟不失败。 */
  readonly error?: Error
}

export interface ProcessorInjectionPlan {
  readonly delayMs?: number
  readonly error?: Error
}

export interface ProcessorFailureInjectionStatus {
  readonly enabled: boolean
  readonly armed: boolean
  readonly rule: ProcessorInjectionRule | null
  readonly remaining: number
  readonly firedCount: number
}

/**
 * 注入缝：处理器唯一依赖的抽象。由调用方提供实现，库不提供默认实现。
 */
export interface ProcessorFailureInjector {
  plan(kind?: ProcessorJobKind, capability?: ProcessorCapability): ProcessorInjectionPlan | undefined
}

export interface ProcessorFailureInjectionOptions {
  /**
   * 启用门控，由调用方提供（例如读取宿主自己的全局开关）。省略时视为已启用——
   * 把注入器显式接进处理器，本身就是"选择启用"。
   */
  readonly isEnabled?: () => boolean
}

export class ProcessorFailureInjection implements ProcessorFailureInjector {
  private readonly isEnabled: () => boolean
  private rule: ProcessorInjectionRule | null = null
  private remaining = 0
  private fired = 0

  constructor(options: ProcessorFailureInjectionOptions = {}) {
    this.isEnabled = options.isEnabled ?? (() => true)
  }

  get enabled(): boolean {
    return this.isEnabled()
  }

  arm(rule: ProcessorInjectionRule): void {
    if (!this.enabled) {
      throw new Error('Processor failure injection is disabled: the injected gate returned false.')
    }
    if (rule.afterJobs !== undefined && (!Number.isInteger(rule.afterJobs) || rule.afterJobs < 0)) {
      throw new Error('Processor failure injection requires afterJobs to be a non-negative integer')
    }
    if (rule.delayMs !== undefined && (!Number.isFinite(rule.delayMs) || rule.delayMs < 0)) {
      throw new Error('Processor failure injection requires delayMs to be a non-negative number')
    }
    if (rule.delayMs === undefined && rule.error === undefined) {
      throw new Error('Processor failure injection requires delayMs or error')
    }
    this.rule = rule
    this.remaining = rule.afterJobs ?? 0
  }

  disarm(): void {
    this.rule = null
    this.remaining = 0
  }

  status(): ProcessorFailureInjectionStatus {
    return { enabled: this.enabled, armed: this.rule !== null, rule: this.rule, remaining: this.remaining, firedCount: this.fired }
  }

  /**
   * 消费一次注入规则。返回本次作业应当执行的延迟/失败；规则是一次性的，
   * 触发后自动解除，避免后续重试被同一规则再次影响。
   *
   * 匹配是**严格**的：规则上声明了 `kind` / `capability`，就必须与作业给出的
   * 对应字段完全相等（作业没给出该字段时不匹配）。否则 `export()` 只带
   * `kind: 'export'` 而不带 capability，任何带 `capability` 限定的规则都会
   * 被误判为匹配而误伤导出。
   */
  plan(kind?: ProcessorJobKind, capability?: ProcessorCapability): ProcessorInjectionPlan | undefined {
    const rule = this.rule
    if (!rule || !this.enabled) return undefined
    if (rule.kind !== undefined && rule.kind !== kind) return undefined
    if (rule.capability !== undefined && rule.capability !== capability) return undefined
    if (this.remaining > 0) {
      this.remaining -= 1
      return undefined
    }
    this.disarm()
    this.fired += 1
    return { delayMs: rule.delayMs, error: rule.error }
  }
}
