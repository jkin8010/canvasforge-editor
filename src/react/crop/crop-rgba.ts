import { normalizeCropRect, type CropRect } from './crop-document.js'
import type { RgbaImage } from '../selection/selection-wand.js'

/**
 * 纯函数：把 RGBA 位图按裁切矩形裁剪到新位图（用于导出应用非破坏 Trim）。
 * 矩形按契约取整并裁剪到图像范围；无效/整幅时返回原图（保持像素不变）。
 */
export function cropRgbaImage(image: RgbaImage, rect: CropRect): RgbaImage {
  const normalized = normalizeCropRect(rect, { width: image.width, height: image.height })
  if (!normalized) return image
  if (normalized.x === 0 && normalized.y === 0 && normalized.width === image.width && normalized.height === image.height) {
    return image
  }
  const data = new Uint8ClampedArray(normalized.width * normalized.height * 4)
  for (let y = 0; y < normalized.height; y += 1) {
    const sourceRow = (normalized.y + y) * image.width + normalized.x
    const targetRow = y * normalized.width
    data.set(
      image.data.subarray(sourceRow * 4, (sourceRow + normalized.width) * 4),
      targetRow * 4,
    )
  }
  return { width: normalized.width, height: normalized.height, data }
}
