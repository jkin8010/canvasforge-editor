/**
 * 处理器输入归一化：把交给 Rust/WASM 的字节统一成 PNG。
 *
 * 为什么需要：Rust 侧有两套解码入口，都只认栅格格式——
 *  - 图像/遮罩**源**走 `photocraft_io::import`（可解码 PNG/JPEG/…，但**不解码 SVG**）；
 *  - `brush` 的 original 与 `mask` 走 `image` crate（本 crate 只开了 `png` feature）。
 * 而文档模型允许 `image/svg+xml` 资产（`createAddRasterMaskPatches`、
 * `createTestMaskDataUrl`、`createRasterMaskFromLayerPatches`、legacy SVG 导入），
 * 这些资产直接送进 Rust 会以 `ImportFailed` 结束，表现为“处理器全线失败”。
 *
 * 归一化放在 `src/processor` 边界（本模块 + `rust-wasm-backend.ts`）而不是改写遮罩创建侧：
 *  - 创建侧只能救**将来**新建的遮罩；已存在的文档/资产、以及导入的 SVG 图像仍然坏；
 *  - 真正需要的是“送进 Rust 的每一份字节都必须是栅格”，这正是边界的职责；
 *  - 这里只用浏览器已有的能力（`HTMLImageElement` + canvas），不引入 Rust SVG 光栅器，
 *    也不需要新增协议字段。
 *
 * 保守性：
 *  - PNG 输入直接在 8 字节签名处短路返回**同一个** `Uint8Array`，行为与开销都不变；
 *  - 环境不支持光栅化（node/vitest、无 DOM）或解码失败时，原字节原样透传，
 *    让 Rust 继续给出它原有的结构化错误，不掩盖真正的坏输入。
 *
 * 归一化结果缓存（PROC-03）：SVG 载荷每次调用都要付 `<img>`+canvas 栅格化，实测
 * 960×640 载荷 **5–18 ms**；同一份未变内容被反复送进来时（`brush` 的 pristine original
 * 每一笔都要用一次、`refine` 反复预览同一个遮罩）这笔开销是纯浪费，因此缓存归一化后的 PNG。
 *
 * **为什么按内容而不是按 `Blob` 实例做键**：调用方每次都会新建 `Blob`
 * （`AssetResolver.resolveBlob` 就是 `new Blob([bytes])`，而每个调用点都 `new AssetResolver()`），
 * 所以同一个未变资产在两次操作里拿到的是**不同**的 `Blob` 对象 —— 以 `Blob` 为键命中率恒为 0。
 * 内容键等价于“同一份不可变字节 ⇒ 同一份 PNG”，并且对“内容被替换”同样安全（内容不同 ⇒ 不同键）。
 *
 * 边界：只缓存非 PNG 载荷（PNG 已短路）、单个载荷 ≤ {@link RASTER_CACHE_MAX_PAYLOAD_BYTES}，
 * 每个光栅化器最多 {@link RASTER_CACHE_MAX_ENTRIES} 条（LRU），因此内存严格有界。
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/** 每个光栅化器最多保留的缓存条目数（LRU 淘汰最久未使用者）。 */
export const RASTER_CACHE_MAX_ENTRIES = 16
/** 超过该体积的载荷不进缓存：实测 SVG 载荷 395–841 B，超大输入不该被复制成键。 */
export const RASTER_CACHE_MAX_PAYLOAD_BYTES = 64 * 1024

/**
 * 缓存按**光栅化器实例**隔离：默认（浏览器）光栅化器是模块级单例，缓存可跨调用命中；
 * 测试注入的临时光栅化器各自独立，互不污染。
 */
const rasterCaches = new WeakMap<RasterizeToPng, Map<string, Uint8Array>>()

function rasterCacheFor(rasterize: RasterizeToPng): Map<string, Uint8Array> {
  let cache = rasterCaches.get(rasterize)
  if (!cache) {
    cache = new Map()
    rasterCaches.set(rasterize, cache)
  }
  return cache
}

/** 内容键：载荷原字节（latin1）+ 影响光栅化结果的选项。逐字节精确，无哈希碰撞。 */
function rasterCacheKey(bytes: Uint8Array, options: RasterizeInputOptions): string | undefined {
  if (bytes.byteLength > RASTER_CACHE_MAX_PAYLOAD_BYTES) return undefined
  return `${options.mimeType ?? ''}\u0000${options.width ?? ''}x${options.height ?? ''}\u0000${toLatin1(bytes)}`
}

function toLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let text = ''
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return text
}

let sharedBrowserRasterizer: RasterizeToPng | undefined

/**
 * 默认光栅化器必须**稳定同一实例**，否则按实例隔离的缓存每次都是新的、命中率恒为 0。
 * 无 DOM 环境返回 `undefined`（且不记忆，方便测试随后 stub 出浏览器能力）。
 */
export function defaultRasterizer(): RasterizeToPng | undefined {
  return sharedBrowserRasterizer ??= resolveBrowserRasterizer()
}

export interface RasterizeInputOptions {
  /** 资产的声明 mimeType；`<img>` 解码 SVG 时必须给出正确的 type。 */
  readonly mimeType?: string
  /** SVG 没有内建尺寸时使用的回退尺寸（来自资产元数据）。 */
  readonly width?: number
  readonly height?: number
}

export type RasterizeToPng = (bytes: Uint8Array, options: RasterizeInputOptions) => Promise<Uint8Array | undefined>

/**
 * 处理器边界上“Blob → 可解码 PNG 字节”的唯一实现。
 *
 * `createRustWasmProcessorBackend` 与 playground 的宿主后端都调用它，避免两处各自
 * 复制字节提取逻辑（正是这种复制让 playground 长期绕过归一化）。
 */
export async function rasterBytes(source: {
  readonly blob: Blob
  readonly mimeType?: string
  readonly width?: number
  readonly height?: number
}): Promise<Uint8Array> {
  const bytes = new Uint8Array(await source.blob.arrayBuffer())
  return ensureRasterPng(bytes, {
    mimeType: source.mimeType,
    width: source.width,
    height: source.height,
  })
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.length) return false
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) return false
  }
  return true
}

/**
 * 返回可用的浏览器光栅化器；在无 DOM 的环境（node/vitest）返回 `undefined`。
 */
export function resolveBrowserRasterizer(): RasterizeToPng | undefined {
  if (typeof document === 'undefined' || typeof globalThis.Image === 'undefined') return undefined
  return async (bytes, options) => {
    const blob = new Blob([copyToArrayBuffer(bytes)], { type: options.mimeType ?? 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    try {
      const image = new globalThis.Image()
      image.src = url
      await image.decode()
      const width = image.naturalWidth || options.width || 0
      const height = image.naturalHeight || options.height || 0
      if (width <= 0 || height <= 0) return undefined
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return undefined
      context.drawImage(image, 0, 0, width, height)
      const png = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png') })
      if (!png) return undefined
      const encoded = new Uint8Array(await png.arrayBuffer())
      return isPngBytes(encoded) ? encoded : undefined
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

/**
 * 保证字节是 Rust/WASM 可解码的 PNG。
 *
 * @param rasterize 仅用于测试注入；默认使用浏览器 canvas 光栅化。
 */
export async function ensureRasterPng(
  bytes: Uint8Array,
  options: RasterizeInputOptions = {},
  rasterize: RasterizeToPng | undefined = defaultRasterizer(),
): Promise<Uint8Array> {
  // PNG 载荷行为不变：8 字节签名短路，返回同一个实例（也不进缓存）。
  if (isPngBytes(bytes) || !rasterize) return bytes

  const cache = rasterCacheFor(rasterize)
  const key = rasterCacheKey(bytes, options)
  if (key !== undefined) {
    const cached = cache.get(key)
    if (cached) {
      // LRU：命中后重新插入到队尾。
      cache.delete(key)
      cache.set(key, cached)
      return cached
    }
  }

  try {
    const converted = await rasterize(bytes, options)
    // 只接受真正的 PNG：光栅化器若交出别的字节，就退回原字节，
    // 保证送进 Rust 的既不是 SVG 也不是未知格式。
    const ok = converted !== undefined && isPngBytes(converted)
    if (ok && key !== undefined) {
      cache.set(key, converted)
      while (cache.size > RASTER_CACHE_MAX_ENTRIES) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
    }
    return ok ? converted : bytes
  } catch {
    // 无法光栅化（非图像字节、解码失败、跨源限制）时保持原样：
    // 由 Rust 报告结构化错误，避免在这里把真实故障吞掉。
    return bytes
  }
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
