/**
 * 让描边颜色在给定底色上可辨认。
 *
 * ## 为什么需要
 *
 * 钢笔用前景色作描边。前景色默认是白色，而新文档的底色也是白色——
 * 画出来的线在画布上完全不可见，图层却真实存在。用户看到的是"画了没反应"。
 *
 * 这里只做一件事：当描边色与底色的**亮度差过小**时，换成黑或白中更远的那个。
 * 用户自己选的高对比颜色一律保留，不做审美干预。
 */

/** 解析 `#rgb` / `#rrggbb`；无法解析返回 null。 */
function parseHex(color: string): { r: number; g: number; b: number } | null {
  const value = color.trim()
  if (!value.startsWith('#')) return null
  const hex = value.slice(1)
  if (hex.length === 3) {
    const r = Number.parseInt(hex[0]! + hex[0]!, 16)
    const g = Number.parseInt(hex[1]! + hex[1]!, 16)
    const b = Number.parseInt(hex[2]! + hex[2]!, 16)
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? { r, g, b } : null
  }
  if (hex.length === 6) {
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? { r, g, b } : null
  }
  return null
}

/** 相对亮度（0 黑 → 1 白）。 */
function luminance(color: string): number | null {
  const rgb = parseHex(color)
  if (!rgb) return null
  const channel = (value: number): number => {
    const normalized = value / 255
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b)
}

/** 亮度差低于该阈值就认为"看不清"。 */
const MIN_CONTRAST = 0.25

/**
 * 返回在 `background` 上可辨认的描边色。
 *
 * 对比足够时原样返回 `color`；不足时在黑/白中选与底色差更大的一个。
 */
export function readableStrokeColor(color: string, background: string | undefined): string {
  const fg = luminance(color)
  const bg = luminance(background ?? '#ffffff')
  if (fg === null || bg === null) return color
  if (Math.abs(fg - bg) >= MIN_CONTRAST) return color
  return bg > 0.5 ? '#000000' : '#ffffff'
}
