import {
  clampSelectionCoverage,
  createSelectionRaster,
  type SelectionRaster,
} from '../../core/selection/index.js'

/**
 * 选区来源 Phase A：把**遮罩/通道灰度**程序化转成选区覆盖度（CUT-01C-2）。
 *
 * 数值纪律沿用冻结契约（`src/core/selection/selection-coverage.ts`）：
 * - coverage 是 0–255 整数，`luminance` 走 BT.601 亮度、`alpha` 直接取 alpha；
 * - **不读 `devicePixelRatio`**、不用 CSS/设备像素：输入永远是源资产像素。
 *
 * 这里只做"像素 → 覆盖度"的纯换算；解码资产字节（PNG/SVG → RGBA）由浏览器侧
 * `decodeSelectionPixels` 完成，并允许测试注入解码器（jsdom 没有 ImageBitmap）。
 */
export type SelectionCoverageMode = 'luminance' | 'alpha'

export interface SelectionPixelData {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export interface SelectionCoverageOptions {
  readonly mode?: SelectionCoverageMode
  readonly inverted?: boolean
}

/** BT.601 亮度（整数取整，与遮罩灰度的既有编码一致）。 */
export function luminanceOf(red: number, green: number, blue: number): number {
  return clampSelectionCoverage(0.299 * red + 0.587 * green + 0.114 * blue)
}

export function createCoverageFromPixels(
  pixels: SelectionPixelData,
  options: SelectionCoverageOptions = {},
): SelectionRaster {
  const { width, height, data } = pixels
  if (data.length !== width * height * 4) {
    throw new RangeError(`Selection source pixels must be RGBA (${width * height * 4}), received ${data.length}`)
  }
  const mode = options.mode ?? 'luminance'
  const inverted = options.inverted ?? false
  const coverage = new Uint8Array(width * height)
  for (let index = 0; index < coverage.length; index += 1) {
    const offset = index * 4
    const value = mode === 'alpha'
      ? clampSelectionCoverage(data[offset + 3]!)
      : luminanceOf(data[offset]!, data[offset + 1]!, data[offset + 2]!)
    coverage[index] = inverted ? 255 - value : value
  }
  return createSelectionRaster(width, height, coverage)
}

/** 从 `ImageData` 风格对象生成 coverage（浏览器路径；测试可直接传纯对象）。 */
export function createCoverageFromImageData(
  image: { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray },
  options: SelectionCoverageOptions = {},
): SelectionRaster {
  return createCoverageFromPixels({ width: image.width, height: image.height, data: image.data }, options)
}

/** 解码器注入点：浏览器用 `createImageBitmap` + canvas；测试用合成像素。 */
export type SelectionPixelDecoder = (bytes: Blob) => Promise<SelectionPixelData>

/**
 * 浏览器默认解码器：`<img>` + canvas 取 RGBA。
 *
 * 为什么不用 `createImageBitmap`：Chromium 的 `createImageBitmap` **不支持 SVG Blob**
 * （本仓 fixture 与"新建栅格遮罩"都允许 `image/svg+xml` 资产），会直接 reject，
 * 表现为"点预览没反应"。`<img>` 对 SVG/PNG/JPEG 都成立，且能拿到自然尺寸（SVG 取 viewBox 尺寸）。
 */
export const decodeSelectionPixels: SelectionPixelDecoder = async (bytes) => {
  const url = URL.createObjectURL(bytes)
  try {
    const image = await loadImageElement(url)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth || image.width
    canvas.height = image.naturalHeight || image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Selection source decoding requires a 2D canvas context')
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    return { width: pixels.width, height: pixels.height, data: pixels.data }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Selection source asset could not be decoded'))
    image.src = url
  })
}
