/**
 * E6.2 基础件：sRGB 传递函数与色调映射。
 *
 * 为什么先做纯函数：16 位/HDR 管线的前提是「颜色在哪个空间里算」这件事被钉死。
 * 当前画布与导出都是 SDR 8-bit（见 i18n 的 hdrNotice），16 位原图只做字节保真；
 * 一旦开始做真正的 HDR 处理，第一步就是这些转换必须唯一且可测。
 *
 * 约定：
 * - 输入输出均为 **0..1 的归一化值**，除非函数名带 8 或 16；
 * - sRGB 采用 IEC 61966-2-1 分段函数，不用 gamma 2.2 近似；
 * - 色调映射只提供可解释的算子，不追求电影级观感。
 */

/** sRGB 编码值（0..1）-> 线性光（0..1）。 */
export function srgbToLinear(value: number): number {
  const v = clamp01(value)
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** 线性光（0..1）-> sRGB 编码值（0..1）。 */
export function linearToSrgb(value: number): number {
  const v = Math.max(0, value)
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
}

/** 8 位 sRGB -> 线性（0..1）。 */
export function srgb8ToLinear(value: number): number {
  return srgbToLinear(clamp8(value) / 255)
}

/** 线性（0..1）-> 8 位 sRGB，四舍五入并夹取。 */
export function linearToSrgb8(value: number): number {
  return Math.round(clamp01(linearToSrgb(value)) * 255)
}

/** 16 位 sRGB -> 线性（0..1）。 */
export function srgb16ToLinear(value: number): number {
  const v = Math.max(0, Math.min(65535, Math.round(value)))
  return srgbToLinear(v / 65535)
}

/** 线性（0..1）-> 16 位 sRGB，夹取并四舍五入。 */
export function linearToSrgb16(value: number): number {
  return Math.round(clamp01(linearToSrgb(value)) * 65535)
}

/**
 * Reinhard 色调映射：L / (1 + L)。
 *
 * 优点是完全单调、无参数、结果恒在 [0,1)；缺点是高光压缩偏平。
 * 作为基线算子足够，复杂观感交给后续算子，不在这里猜。
 */
export function reinhardToneMap(linear: number): number {
  const l = Math.max(0, linear)
  return l / (1 + l)
}

/** 带曝光的 Reinhard：先乘曝光再压缩。 */
export function reinhardToneMapExposed(linear: number, exposure: number): number {
  const scale = Math.pow(2, exposure)
  return reinhardToneMap(Math.max(0, linear) * scale)
}

/** 对 RGB 三元组批量应用算子。 */
export function mapRgb(
  rgb: readonly [number, number, number],
  fn: (value: number) => number,
): [number, number, number] {
  return [fn(rgb[0]), fn(rgb[1]), fn(rgb[2])]
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function clamp8(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
}
