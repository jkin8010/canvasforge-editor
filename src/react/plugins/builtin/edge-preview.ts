/**
 * EDGE-REFINE-03：Refine Edge 预览绘制（纯函数，ctx 由调用方提供，便于 golden 单测）。
 *
 * 四种模式都在 **ROI 内**裁剪绘制，ROI 外不落笔（不写文档/History）：
 * - `overlay`：matte 叠品红；
 * - `black-white`：黑底 + matte；
 * - `transparent`：棋盘格 + matte；
 * - `onion-skin`：matte 半透明绘制，让下方编辑器画布里的**原图层 source** 透出来，
 *   再叠一层低透明度品红；用于毛发/薄纱边缘检查（原图可见 + matte 覆盖）。
 */
export const EDGE_PREVIEW_MODES = ['overlay', 'black-white', 'transparent', 'onion-skin'] as const

export type EdgePreviewMode = (typeof EDGE_PREVIEW_MODES)[number]

export function drawEdgePreview(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  roi: { x: number; y: number; width: number; height: number },
  mode: EdgePreviewMode,
  zoom: number,
): void {
  context.save()
  context.beginPath()
  context.rect(roi.x, roi.y, roi.width, roi.height)
  context.clip()
  if (mode === 'transparent') {
    const cell = Math.max(2, 8 / Math.max(0.25, zoom))
    for (let y = 0; y < roi.height; y += cell) {
      for (let x = 0; x < roi.width; x += cell) {
        context.fillStyle = ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0) ? '#cccccc' : '#ffffff'
        context.fillRect(roi.x + x, roi.y + y, Math.min(cell, roi.width - x), Math.min(cell, roi.height - y))
      }
    }
    context.drawImage(image, roi.x, roi.y)
  } else if (mode === 'black-white') {
    context.fillStyle = '#000000'
    context.fillRect(roi.x, roi.y, roi.width, roi.height)
    context.drawImage(image, roi.x, roi.y)
  } else if (mode === 'onion-skin') {
    // 半透明 matte：编辑器画布（原图层 + zoom/pan 已对齐）在 ROI 下可见，
    // 再叠低透明度品红便于分辨 matte 边界。
    context.globalAlpha = 0.68
    context.drawImage(image, roi.x, roi.y)
    context.globalAlpha = 0.3
    context.fillStyle = 'rgba(255, 40, 150, 1)'
    context.fillRect(roi.x, roi.y, roi.width, roi.height)
    context.globalAlpha = 1
  } else {
    // 叠加只高亮 **边缘带**（0<Alpha<255），不要把整块 matte/前景染成品红方块。
    // black-white/transparent 仍展示完整掩膜，属于检查视图。
    const tinted = document.createElement('canvas')
    tinted.width = Math.max(1, Math.ceil(roi.width))
    tinted.height = Math.max(1, Math.ceil(roi.height))
    const tintContext = tinted.getContext('2d', { willReadFrequently: true })
    if (tintContext) {
      tintContext.drawImage(image, roi.x, roi.y, roi.width, roi.height, 0, 0, roi.width, roi.height)
      const pixels = tintContext.getImageData(0, 0, tinted.width, tinted.height)
      for (let index = 3; index < pixels.data.length; index += 4) {
        const alpha = pixels.data[index] ?? 0
        pixels.data[index] = alpha > 8 && alpha < 247 ? 255 : 0
      }
      tintContext.putImageData(pixels, 0, 0)
      tintContext.globalCompositeOperation = 'source-in'
      tintContext.fillStyle = 'rgba(255, 40, 150, .82)'
      tintContext.fillRect(0, 0, tinted.width, tinted.height)
      context.drawImage(tinted, roi.x, roi.y, roi.width, roi.height)
    }
  }
  context.restore()
}
