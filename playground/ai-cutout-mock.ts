import type {
  AiCutoutCandidate,
  AiCutoutProvider,
  AiCutoutRequest,
} from '../src/react/ai/provider.js'
import { aiCutoutRegistry, type AiCutoutRegistry } from '../src/react/ai/registry.js'

/**
 * E3-AI-01 Mock AI 抠图 Provider（**只在 Playground 注册**）。
 *
 * - 确定性：同一请求尺寸永远得到同一椭圆覆盖度（AA 带内线性回落）；
 * - `mock`：分片进度后成功；`mock-slow`：1.2s 后成功（取消/迟到用例）；
 * - `mock-fail`：立即失败（失败 + 重试用例）；
 * - 全部尊重 AbortSignal；不写文档，只返回候选覆盖度。
 */
export const AI_MOCK_ELLIPSE_RADIUS_RATIO = 0.36
export const AI_MOCK_ELLIPSE_AA = 2

function clampCoverage(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

/** 确定性椭圆覆盖度（纯函数；供单测复现）。 */
export function createMockEllipseCoverage(width: number, height: number): Uint8Array {
  const coverage = new Uint8Array(width * height)
  const centerX = width / 2
  const centerY = height / 2
  const radiusX = Math.max(1, Math.min(width, height) * AI_MOCK_ELLIPSE_RADIUS_RATIO)
  const radiusY = radiusX
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x + 0.5 - centerX) / radiusX
      const dy = (y + 0.5 - centerY) / radiusY
      const distance = Math.hypot(dx, dy)
      const pixelDistance = distance * radiusX
      const value = pixelDistance <= radiusX - AI_MOCK_ELLIPSE_AA
        ? 255
        : pixelDistance >= radiusX
          ? 0
          : clampCoverage((255 * (radiusX - pixelDistance)) / AI_MOCK_ELLIPSE_AA)
      coverage[y * width + x] = value
    }
  }
  return coverage
}

async function coverageBlob(coverage: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('AI mock provider requires a 2D canvas context')
  const image = context.createImageData(width, height)
  for (let index = 0; index < coverage.length; index += 1) {
    const value = coverage[index]!
    const offset = index * 4
    image.data[offset] = value
    image.data[offset + 1] = value
    image.data[offset + 2] = value
    image.data[offset + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('AI mock provider failed to encode candidate')), 'image/png')
  })
}

function abortError(): Error {
  const error = new Error('AI mock provider aborted')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError()
}

async function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function createCandidate(request: AiCutoutRequest, providerId: string): Promise<AiCutoutCandidate> {
  const width = Math.max(1, Math.round(request.source.width))
  const height = Math.max(1, Math.round(request.source.height))
  const coverage = createMockEllipseCoverage(width, height)
  const blob = await coverageBlob(coverage, width, height)
  return {
    mask: { blob, width, height, mimeType: 'image/png', assetId: `ai-${providerId}-candidate` },
    confidence: providerId === 'mock' ? 0.9 : 0.75,
    source: { providerId, model: 'mock-ellipse', revision: '1' },
    metadata: { deterministic: true, providerId },
  }
}

const mockProvider: AiCutoutProvider = {
  id: 'mock',
  label: 'Mock ellipse (fast)',
  supports: () => true,
  async run(request, signal, onProgress) {
    for (const progress of [0.25, 0.55, 0.8]) {
      throwIfAborted(signal)
      onProgress({ progress })
      await abortableDelay(35, signal)
    }
    throwIfAborted(signal)
    const candidate = await createCandidate(request, 'mock')
    onProgress({ progress: 1 })
    return candidate
  },
}

const mockSlowProvider: AiCutoutProvider = {
  id: 'mock-slow',
  label: 'Mock ellipse (1.2s)',
  supports: () => true,
  async run(request, signal, onProgress) {
    onProgress({ progress: 0.1 })
    await abortableDelay(1200, signal)
    throwIfAborted(signal)
    const candidate = await createCandidate(request, 'mock-slow')
    onProgress({ progress: 1 })
    return candidate
  },
}

const mockFailProvider: AiCutoutProvider = {
  id: 'mock-fail',
  label: 'Mock ellipse (always fails)',
  supports: () => true,
  async run(_request, signal, onProgress) {
    await abortableDelay(60, signal)
    throwIfAborted(signal)
    onProgress({ progress: 0.3 })
    const error = new Error('mock-fail: synthetic AI provider failure')
    error.name = 'MockProviderError'
    throw error
  },
}

export const AI_CUTOUT_MOCK_PROVIDERS: readonly AiCutoutProvider[] = [
  mockProvider,
  mockSlowProvider,
  mockFailProvider,
]

/** 注册全部 Mock Provider（默认选用 `mock`）。返回注销函数。 */
export function registerMockAiCutoutProviders(registry: AiCutoutRegistry = aiCutoutRegistry): () => void {
  const unregister = AI_CUTOUT_MOCK_PROVIDERS.map((provider) => registry.register(provider))
  registry.select('mock')
  return () => {
    for (const remove of unregister) remove()
  }
}
