import {
  ProcessorFailureInjection,
  type ProcessorFailureInjectionStatus,
  type ProcessorInjectionRule,
} from '../src/processor/index.js'

/**
 * Playground 层的 Processor 失败注入接线。
 *
 * 库（`src/processor/**`）是纯注入实现：不读全局标志、不装全局句柄、没有全局单例。
 * "宿主是否允许注入"是宿主自己的策略，因此由本层承担：
 * - E2E 在 `page.addInitScript`（或任何先于应用启动的脚本）里设置
 *   `globalThis.__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__ = true`；
 * - 只有该标志为 `true` 时才安装 `globalThis.__canvasforgeProcessorFailureInjection` 句柄，
 *   并把同一个注入器实例通过构造选项交给 `RustWasmImageProcessor`；
 * - 句柄 API 与历史保持一致：`arm(rule)` / `disarm()` / `status()` / `isEnabled()`。
 */
export const PROCESSOR_FAILURE_INJECTION_FLAG = '__CANVASFORGE_ALLOW_PROCESSOR_FAILURE_INJECTION__'
export const PROCESSOR_FAILURE_INJECTION_GLOBAL = '__canvasforgeProcessorFailureInjection'

interface GlobalWithInjection {
  [PROCESSOR_FAILURE_INJECTION_FLAG]?: unknown
  [PROCESSOR_FAILURE_INJECTION_GLOBAL]?: unknown
}

export function isProcessorFailureInjectionEnabled(target: unknown = globalThis): boolean {
  return (target as GlobalWithInjection | undefined)?.[PROCESSOR_FAILURE_INJECTION_FLAG] === true
}

let injection: ProcessorFailureInjection | undefined

/**
 * Playground 唯一的注入器实例。句柄与处理器必须共用同一个实例，否则页面内
 * `arm()` 装到 A 上、处理器却查 B，注入会静默失效。
 */
export function getProcessorFailureInjection(): ProcessorFailureInjection {
  injection ??= new ProcessorFailureInjection({
    isEnabled: () => isProcessorFailureInjectionEnabled(),
  })
  return injection
}

/** 安装全局句柄；未显式开启（或已安装）时不产生任何副作用。 */
export function installProcessorFailureInjectionGlobal(target: unknown = globalThis): boolean {
  if (!isProcessorFailureInjectionEnabled(target)) return false
  const holder = target as GlobalWithInjection
  if (holder[PROCESSOR_FAILURE_INJECTION_GLOBAL]) return true
  const active = getProcessorFailureInjection()
  holder[PROCESSOR_FAILURE_INJECTION_GLOBAL] = {
    arm: (rule: ProcessorInjectionRule) => active.arm(rule),
    disarm: () => active.disarm(),
    status: (): ProcessorFailureInjectionStatus => active.status(),
    isEnabled: () => active.enabled,
  }
  return true
}
