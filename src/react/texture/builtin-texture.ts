/**
 * 内置示例纹理（TEX-01）。
 *
 * 放在 `src/react/` 而不是 `playground/`：图层菜单是正式编辑器的一部分，
 * 不能反向依赖 playground。产品宿主将来会用素材库替换这里，
 * 因此这只是一份"没有素材库时也能体验贴图"的兜底资源。
 *
 * 选**彩色棋盘 + 对角条纹**有明确理由：棋盘格能一眼看出透视是否被正确校正
 * （平面 vs 四角透视的差异在纯直条纹上几乎看不出来）。
 */

/** 内置纹理尺寸。 */
export const BUILTIN_TEXTURE_SIZE = 96

/** 内置纹理资产 id（幂等注册用）。 */
export const BUILTIN_TEXTURE_ASSET_ID = 'editor-builtin-texture'

/** 内置纹理 revision。 */
export const BUILTIN_TEXTURE_REVISION = 'builtin-texture-v1'

let cachedDataUrl: string | undefined

/** 生成内置纹理的 PNG data URL（惰性、只算一次）。 */
export function builtinTextureDataUrl(): string {
  if (cachedDataUrl) return cachedDataUrl
  cachedDataUrl = createCheckerPngDataUrl(BUILTIN_TEXTURE_SIZE, BUILTIN_TEXTURE_SIZE, (data) => {
    const cell = 16
    for (let y = 0; y < BUILTIN_TEXTURE_SIZE; y += 1) {
      for (let x = 0; x < BUILTIN_TEXTURE_SIZE; x += 1) {
        const offset = (y * BUILTIN_TEXTURE_SIZE + x) * 4
        const checker = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0
        const stripe = (x + y) % 32 < 8
        data[offset] = checker ? 240 : 60
        data[offset + 1] = stripe ? 210 : checker ? 180 : 90
        data[offset + 2] = checker ? 80 : 200
        data[offset + 3] = 255
      }
    }
  })
  return cachedDataUrl
}

/**
 * 把内置纹理注册进文档（幂等）。
 *
 * 返回 `{ assetId, revision }` 供 `beginTexture` 使用。
 */
export function ensureBuiltinTextureAsset(document: {
  assets: Record<string, unknown>
}): { assetId: string; revision: string } {
  if (!document.assets[BUILTIN_TEXTURE_ASSET_ID]) {
    document.assets[BUILTIN_TEXTURE_ASSET_ID] = {
      id: BUILTIN_TEXTURE_ASSET_ID,
      kind: 'image',
      mimeType: 'image/png',
      source: { kind: 'data', data: builtinTextureDataUrl() },
      width: BUILTIN_TEXTURE_SIZE,
      height: BUILTIN_TEXTURE_SIZE,
    }
  }
  return { assetId: BUILTIN_TEXTURE_ASSET_ID, revision: BUILTIN_TEXTURE_REVISION }
}

/** 生成 8-bit RGBA PNG 的 data URL（store deflate，浏览器内可用）。 */
function createCheckerPngDataUrl(
  width: number,
  height: number,
  fill: (data: Uint8ClampedArray) => void,
): string {
  const pixels = new Uint8ClampedArray(width * height * 4)
  fill(pixels)

  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0 // filter: none
    raw.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1)
  }

  const crcTable = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
      let value = index
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[index] = value >>> 0
    }
    return table
  })()
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
    const body = new Uint8Array(typeBytes.length + data.length)
    body.set(typeBytes, 0)
    body.set(data, typeBytes.length)
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(body, 4)
    view.setUint32(8 + data.length, crc32(body))
    return out
  }
  const adler32 = (data: Uint8Array): number => {
    let a = 1
    let b = 0
    for (const byte of data) {
      a = (a + byte) % 65521
      b = (b + a) % 65521
    }
    return ((b << 16) | a) >>> 0
  }
  const storeDeflate = (data: Uint8Array): Uint8Array => {
    const blocks: Uint8Array[] = []
    const maxBlock = 0xffff
    for (let offset = 0; offset < data.length; offset += maxBlock) {
      const end = Math.min(data.length, offset + maxBlock)
      const length = end - offset
      const last = end >= data.length ? 1 : 0
      const block = new Uint8Array(5 + length)
      block[0] = last
      block[1] = length & 0xff
      block[2] = (length >>> 8) & 0xff
      block[3] = ~length & 0xff
      block[4] = (~length >>> 8) & 0xff
      block.set(data.subarray(offset, end), 5)
      blocks.push(block)
    }
    const body = blocks.reduce((sum, entry) => sum + entry.length, 0)
    const out = new Uint8Array(2 + body + 4)
    out[0] = 0x78
    out[1] = 0x01
    let cursor = 2
    for (const entry of blocks) {
      out.set(entry, cursor)
      cursor += entry.length
    }
    const adler = adler32(data)
    out[cursor] = (adler >>> 24) & 0xff
    out[cursor + 1] = (adler >>> 16) & 0xff
    out[cursor + 2] = (adler >>> 8) & 0xff
    out[cursor + 3] = adler & 0xff
    return out
  }

  const header = new Uint8Array(13)
  const headerView = new DataView(header.buffer)
  headerView.setUint32(0, width)
  headerView.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  const chunks = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', storeDeflate(raw)),
    chunk('IEND', new Uint8Array()),
  ]
  const total = chunks.reduce((sum, entry) => sum + entry.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const entry of chunks) {
    png.set(entry, offset)
    offset += entry.length
  }
  let binary = ''
  for (const byte of png) binary += String.fromCharCode(byte)
  return `data:image/png;base64,${btoa(binary)}`
}
