import { expect, type Page } from '@playwright/test'

/**
 * 画布像素度量的**确定性**等待助手（TEST-ROBUST-01）。
 *
 * 背景：部分画布 E2E 用「事件发完 → 立刻单次取样」的固定窗口度量。Leafer 的画布合成由
 * `requestAnimationFrame` 驱动，渲染停顿/机器负载下取样可能落在合成之前，于是读到 `changed === 0`
 * 这种**假失败**（同一用例单跑必过、全量偶尔红）。已用「人为延迟 rAF 回调」确定性复现：
 * 两个目标用例分别 `Expected: > 4000 / Received: 0`、`Expected: > 200 / Received: 0`。
 *
 * 这里的判据不是"放宽阈值"，而是把「某窗口内单次采样超过阈值」改成
 * 「**超时前该不变量必然成立**」：每轮先 flush 两帧（让挂起的合成落地）再取样，直到不变量成立。
 * 调用方**保留原有断言与阈值**，并对轮询成功时的那一次取样再做一次原断言。
 */

/**
 * 等待不变量成立的上限。这不是放宽既有断言，而是"最终必然成立"的**截止时间**：
 * 两个 spec 原本就用 `30_000` 等处理器提交/资产写回信号，这里沿用同一上限。
 * 正常情况下一到两帧（约 16–32ms）即满足。
 */
export const CANVAS_SETTLE_TIMEOUT_MS = 30_000

/** flush 两帧：`requestAnimationFrame` × 2，确保本次事件触发的合成已经落地。 */
export async function flushPaintFrames(page: Page, frames = 2): Promise<void> {
  await page.evaluate(async (count) => {
    for (let index = 0; index < count; index += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
  }, frames)
}

export interface CanvasSettleOptions<T> {
  /** 不变量：返回 true 表示"最终必然成立"的那个状态已经出现。 */
  isSettled(value: T): boolean
  /** 失败信息（`expect.poll` 的 message）。 */
  message: string
  /** 失败诊断用的取样描述（默认 JSON）。 */
  describe?(value: T): string
  /** 覆盖截止时间（默认 {@link CANVAS_SETTLE_TIMEOUT_MS}）。 */
  timeout?: number
}

function describeSample<T>(value: T, describe?: (value: T) => string): string {
  if (describe) return describe(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/**
 * 轮询画布度量直到不变量成立，返回**满足不变量时**的那次取样。
 *
 * 每轮内部先 {@link flushPaintFrames} 再取样；失败时 `expect.poll` 的输出会带上最后一次取样
 * （例如 `{"changed":0,...}`），便于区分"真的没画出来"与"还没画出来"。
 */
export async function pollSettledCanvas<T>(
  page: Page,
  sample: () => Promise<T>,
  options: CanvasSettleOptions<T>,
): Promise<T> {
  const holder: { value?: T } = {}
  await expect
    .poll(
      async () => {
        await flushPaintFrames(page)
        const value = await sample()
        holder.value = value
        return options.isSettled(value) ? 'settled' : `not-settled: ${describeSample(value, options.describe)}`
      },
      {
        timeout: options.timeout ?? CANVAS_SETTLE_TIMEOUT_MS,
        intervals: [16, 32, 50, 100, 200, 400],
        message: options.message,
      },
    )
    .toBe('settled')
  return holder.value as T
}

/** flush 两帧后取一次样（用于紧随 `pollSettledCanvas` 之后的"已稳定"快照）。 */
export async function sampleAfterPaint<T>(page: Page, sample: () => Promise<T>): Promise<T> {
  await flushPaintFrames(page)
  return sample()
}
