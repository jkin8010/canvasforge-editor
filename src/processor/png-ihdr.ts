/**
 * HDR-16BIT-01：不依赖 Rust/WASM 的 PNG IHDR 读取（导入首帧/保真提示用）。
 * 只解析签名 + 首个 IHDR；IDAT 解码仍走既有浏览器/Rust 路径。
 */
export interface PngIhdr {
  readonly width: number
  readonly height: number
  readonly bitDepth: number
  readonly colorType: number
  readonly colorTypeName: string
  readonly compression: number
  readonly filter: number
  readonly interlace: number
  /** 原始 16-bit 图像（灰度/RGB/灰度+alpha/RGBA 均可能）。 */
  readonly highBitDepth: boolean
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const COLOR_TYPE_NAMES: Record<number, string> = {
  0: 'grayscale',
  2: 'rgb',
  3: 'palette',
  4: 'grayscale-alpha',
  6: 'rgba',
}

export function parsePngIhdr(bytes: Uint8Array): PngIhdr | undefined {
  if (bytes.length < 33) return undefined
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return undefined
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunkLength = view.getUint32(8)
  const chunkType = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)
  if (chunkType !== 'IHDR' || chunkLength !== 13) return undefined
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (width === 0 || height === 0) return undefined
  const bitDepth = bytes[24]!
  const colorType = bytes[25]!
  const compression = bytes[26]!
  const filter = bytes[27]!
  const interlace = bytes[28]!
  const name = COLOR_TYPE_NAMES[colorType]
  if (!name || compression !== 0 || filter !== 0 || interlace > 1) return undefined
  const validDepth = colorType === 0
    ? [1, 2, 4, 8, 16].includes(bitDepth)
    : colorType === 3
      ? [1, 2, 4, 8].includes(bitDepth)
      : [8, 16].includes(bitDepth)
  if (!validDepth) return undefined
  return { width, height, bitDepth, colorType, colorTypeName: name, compression, filter, interlace, highBitDepth: bitDepth === 16 }
}

/** data URL（PNG base64）→ IHDR；用于打开 .canvasforge 后恢复提示。 */
export function parsePngIhdrFromDataUrl(dataUrl: string): PngIhdr | undefined {
  const match = /^data:image\/png;base64,([a-z0-9+/=]+)$/i.exec(dataUrl.trim())
  if (!match) return undefined
  try {
    // 只需要前 33 字节；解码前 64 个 base64 字符即可。
    const binary = atob(match[1]!.slice(0, 64))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return parsePngIhdr(bytes)
  } catch {
    return undefined
  }
}
