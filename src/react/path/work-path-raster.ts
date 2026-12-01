import type { WorkPath } from './pen-state.js'

/**
 * 把工作路径栅格化成**选区蒙版**（亮度编码）。
 *
 * ## 为什么是亮度而不是 alpha
 *
 * 编辑器的选区蒙版约定是：RGB 存覆盖度、alpha 恒为 255
 * （见 `coverageToPngDataUrl`）。用 alpha 编码的图会被当成"整幅全选"，
 * 这正是之前套索填充变矩形的根因。这里沿用同一约定，避免重犯。
 *
 * 返回画布尺寸的 PNG dataURL；环境不可用时返回 null。
 */
export function createWorkPathMask(
  documentWidth: number,
  documentHeight: number,
  workPath: WorkPath,
): string | null {
  if (typeof document === 'undefined') return null
  const width = Math.max(1, Math.round(documentWidth))
  const height = Math.max(1, Math.round(documentHeight))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null

  // 底色黑 = 未选中；路径填充白 = 选中。
  context.fillStyle = '#000000'
  context.fillRect(0, 0, width, height)
  context.save()
  context.translate(workPath.x, workPath.y)
  context.fillStyle = '#ffffff'
  context.fill(new Path2D(workPath.pathData))
  context.restore()

  // 把灰度写进 RGB，alpha 拉满。
  const image = context.getImageData(0, 0, width, height)
  for (let index = 0; index < image.data.length; index += 4) {
    const value = image.data[index] ?? 0
    image.data[index] = value
    image.data[index + 1] = value
    image.data[index + 2] = value
    image.data[index + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}
