/**
 * E6.2c：16 位 → 8 位降位深，带显式记录。
 *
 * 两条路径，必须区分清楚：
 *
 * 1. `quantize`（默认）：16 位 sRGB 与 8 位 sRGB 在**同一编码空间**，直接线性量化
 *    （`round(v * 255 / 65535)`）就是数学正确的最小误差做法。不要在这里先线性化再编码，
 *    来回转换只会引入额外误差。
 * 2. `tonemap`：只有需要压高光时才启用。此时必须经过线性光做光学计算，
 *    再编码回 sRGB 8 位。
 *
 * 无论走哪条，`record` 都要写清路径与参数——「降位深」是有损动作，必须可追溯。
 */

import type { Png16Image } from '../../processor/png16.js'
import { linearToSrgb8, reinhardToneMapExposed, srgb16ToLinear } from './transfer.js'

export type DownconvertToneMap = 'none' | 'reinhard'

export interface DownconvertOptions {
  readonly toneMap?: DownconvertToneMap
  /** 曝光补偿（EV），仅在 toneMap 不为 none 时生效。 */
  readonly exposure?: number
}

export interface DownconvertRecord {
  readonly sourceBitDepth: 16
  readonly targetBitDepth: 8
  readonly mode: 'quantize' | 'tonemap'
  readonly toneMap: DownconvertToneMap
  readonly exposure: number
}

export interface DownconvertResult {
  readonly width: number
  readonly height: number
  readonly rgba8: Uint8ClampedArray
  readonly record: DownconvertRecord
}

const MAX16 = 65535

function quantize16to8(sample: number): number {
  const clamped = sample < 0 ? 0 : sample > MAX16 ? MAX16 : sample
  return Math.round((clamped * 255) / MAX16)
}

/**
 * 把 16 位解码结果降为 8 位 RGBA。
 *
 * - RGB 输入会补 alpha = 255；
 * - alpha 通道永远只量化，不参与色调映射（它不是光强）；
 * - 不修改入参。
 */
export function downconvertPng16(
  image: Png16Image,
  options: DownconvertOptions = {},
): DownconvertResult {
  const toneMap = options.toneMap ?? 'none'
  const exposure = Number.isFinite(options.exposure) ? (options.exposure as number) : 0
  const useToneMap = toneMap !== 'none'
  const channels = image.channels
  const pixelCount = image.width * image.height
  const rgba8 = new Uint8ClampedArray(pixelCount * 4)

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const base = pixel * channels
    const target = pixel * 4

    for (let channel = 0; channel < 3; channel += 1) {
      const sample = image.samples[base + channel] ?? 0
      rgba8[target + channel] = useToneMap
        ? linearToSrgb8(reinhardToneMapExposed(srgb16ToLinear(sample), exposure))
        : quantize16to8(sample)
    }

    rgba8[target + 3] = channels === 4 ? quantize16to8(image.samples[base + 3] ?? 0) : 255
  }

  return {
    width: image.width,
    height: image.height,
    rgba8,
    record: {
      sourceBitDepth: 16,
      targetBitDepth: 8,
      mode: useToneMap ? 'tonemap' : 'quantize',
      toneMap,
      exposure: useToneMap ? exposure : 0,
    },
  }
}
