/**
 * 模型权重的按需下载与本地缓存。
 *
 * 抠图权重 20–40MB，不该随包发布：绝大多数会话用不到它。首次使用时下载，
 * 之后从 Cache Storage 直接读——再次进入编辑器不再联网。
 *
 * 这里只管"字节怎么来"，与模型的具体输入输出无关。
 */

export interface ModelAsset {
  readonly url: string
  /** 缓存键：换模型版本时改它即可让旧缓存自然失效。 */
  readonly cacheKey: string
  readonly byteSize?: number
}

const CACHE_NAME = 'canvasforge-sam-weights-v1'

export interface DownloadProgress {
  readonly loaded: number
  readonly total: number
}

/**
 * 取模型字节：先查缓存，未命中再下载并写入缓存。
 *
 * 下载失败或环境不支持 Cache Storage 时退化为直接返回网络响应——
 * 慢，但功能可用，不会因为缓存问题让功能整体不可用。
 */
export async function loadModelBytes(
  asset: ModelAsset,
  options: {
    signal?: AbortSignal
    onProgress?: (progress: DownloadProgress) => void
  } = {},
): Promise<ArrayBuffer> {
  const cache = await openCache()
  const cached = cache ? await cache.match(asset.cacheKey) : undefined
  if (cached) return await cached.arrayBuffer()

  const response = await fetch(asset.url, { signal: options.signal })
  if (!response.ok) throw new Error(`模型下载失败：HTTP ${response.status}`)

  const total = Number(response.headers.get('content-length') ?? 0) || asset.byteSize || 0
  const buffer = total > 0 && response.body
    ? await readWithProgress(response, total, options.onProgress)
    : await response.arrayBuffer()

  if (cache) {
    // 缓存写入失败不影响本次使用，下次再下即可。
    try {
      await cache.put(asset.cacheKey, new Response(buffer.slice(0), {
        headers: { 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' },
      }))
    } catch {
      // 配额不足等：忽略。
    }
  }
  return buffer
}

async function openCache(): Promise<Cache | undefined> {
  try {
    if (typeof caches === 'undefined') return undefined
    return await caches.open(CACHE_NAME)
  } catch {
    return undefined
  }
}

async function readWithProgress(
  response: Response,
  total: number,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<ArrayBuffer> {
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.byteLength
    onProgress?.({ loaded, total })
  }
  const merged = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged.buffer
}
