/**
 * 图案源：把用户上传的图片处理成可安全存进文档的图案。
 *
 * ## 为什么要在这里缩放
 *
 * 图案以 dataURL 形式写进 `canvasData` / `.canvasforge`，它会成为**文档体积的一部分**，
 * 而不是躺在对象存储里。一张手机照片直接塞进去会让文档膨胀到几十 MB，
 * 每次打开都要解码。
 *
 * 而且再大的图也没用：Leafer 在平铺模式下对超过 4096×2160 的图会自行优化显示，
 * 存 8000px 只是让文件更大、渲染并不会更清晰。
 *
 * 所以入口处就缩到 `MAX_PATTERN_EDGE`，并尽量压到 `MAX_PATTERN_BYTES` 以内。
 * 缩不进去就降采样继续压，**不拒绝用户**——拖一张照片进来得到可用图案，
 * 比弹一句"太大了"有用。
 */

/** 图案单边最大像素。 */
export const MAX_PATTERN_EDGE = 1024

/** 图案 dataURL 的目标体积上限（约 512KB）。 */
export const MAX_PATTERN_BYTES = 512 * 1024

export interface PatternSource {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}

/** 估算 dataURL 解码后的字节数（base64 膨胀约 4/3）。 */
function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  return Math.floor((base64.length * 3) / 4)
}

/**
 * 读取图片文件并生成图案源。
 *
 * 先按最长边缩放到 `MAX_PATTERN_EDGE`，若仍超过体积上限则逐次缩小重编码。
 * 返回的 `width`/`height` 是**编码后**的尺寸，图案资产按它登记。
 */
export async function loadPatternSource(file: File): Promise<PatternSource> {
  if (typeof document === 'undefined') throw new Error('图案处理需要浏览器环境')

  const bitmap = await createImageBitmap(file)
  try {
    let scale = Math.min(1, MAX_PATTERN_EDGE / Math.max(bitmap.width, bitmap.height))
    // 最多再降 4 轮，避免极端输入下无限循环。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const encoded = encode(bitmap, scale)
      if (dataUrlBytes(encoded.dataUrl) <= MAX_PATTERN_BYTES || attempt === 4) {
        return encoded
      }
      scale *= 0.75
    }
    // 循环内必然 return，这里只为类型完备。
    return encode(bitmap, scale)
  } finally {
    bitmap.close()
  }
}

function encode(bitmap: ImageBitmap, scale: number): PatternSource {
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建图案画布')
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, width, height)
  return { dataUrl: canvas.toDataURL('image/png'), width, height }
}
