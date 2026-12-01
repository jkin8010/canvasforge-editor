import { createSelectionRaster, type SelectionRaster } from '../src/core/selection/index.js'
import type { ReactEditorPlugin } from '../src/react/plugins/types.js'
import type {
  ObjectSelectionProvider,
  ObjectSelectionRequest,
  ObjectSelectionResult,
} from '../src/react/selection/object-selection.js'

/**
 * CUT-05 Mock Object Selection Provider（**只在 Playground 注册**）。
 *
 * 确定性、可重复：同一 request（同尺寸/提示）永远得到同一覆盖度；不依赖网络/模型。
 * - `mock`：置信度 0.9；`mock-low`：0.3（低置信度路径）；`mock-fail`：直接 failed；
 * - `mock-slow`：延迟 1.2s 后成功（用于取消/过期 E2E），尊重 AbortSignal；
 * - point ⇒ 以提示点为中心、半径 180 文档像素的椭圆（1.5px AA 带）；
 * - box ⇒ 圆角矩形（半径 24，1.5px AA 带）。
 */

export const OBJECT_SELECTION_MOCK_RADIUS = 180
export const OBJECT_SELECTION_MOCK_BOX_RADIUS = 24
export const OBJECT_SELECTION_MOCK_AA = 1.5

function clampCoverage(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

/** point 提示的确定性椭圆覆盖率（文档坐标；AA 带内线性回落）。 */
export function ellipseCoverage(
  documentWidth: number,
  documentHeight: number,
  point: { readonly x: number; readonly y: number },
  radius = OBJECT_SELECTION_MOCK_RADIUS,
): SelectionRaster {
  const raster = createSelectionRaster(documentWidth, documentHeight)
  const aa = OBJECT_SELECTION_MOCK_AA
  for (let y = 0; y < documentHeight; y += 1) {
    for (let x = 0; x < documentWidth; x += 1) {
      const distance = Math.hypot(x + 0.5 - point.x, y + 0.5 - point.y)
      const coverage = distance <= radius - aa
        ? 255
        : distance >= radius
          ? 0
          : clampCoverage((255 * (radius - distance)) / aa)
      raster.coverage[y * documentWidth + x] = coverage
    }
  }
  return raster
}

/** box 提示的确定性圆角矩形覆盖率（文档坐标；AA 带内线性回落）。 */
export function roundedBoxCoverage(
  documentWidth: number,
  documentHeight: number,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  radius = OBJECT_SELECTION_MOCK_BOX_RADIUS,
): SelectionRaster {
  const raster = createSelectionRaster(documentWidth, documentHeight)
  const aa = OBJECT_SELECTION_MOCK_AA
  const halfWidth = Math.abs(box.width) / 2
  const halfHeight = Math.abs(box.height) / 2
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  const corner = Math.max(0, Math.min(radius, Math.min(halfWidth, halfHeight)))
  for (let y = 0; y < documentHeight; y += 1) {
    for (let x = 0; x < documentWidth; x += 1) {
      const dx = Math.abs(x + 0.5 - centerX) - halfWidth + corner
      const dy = Math.abs(y + 0.5 - centerY) - halfHeight + corner
      const distance = dx <= 0 && dy <= 0
        ? Math.max(dx, dy)
        : Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - corner
      const coverage = distance <= -aa
        ? 255
        : distance >= 0
          ? 0
          : clampCoverage((255 * -distance) / aa)
      raster.coverage[y * documentWidth + x] = coverage
    }
  }
  return raster
}

type MockBehavior = 'ok' | 'fail' | 'slow' | 'stubborn'

export interface MockProviderOptions {
  readonly id: string
  readonly label: string
  readonly confidence: number
  readonly behavior: MockBehavior
  readonly delayMs?: number
}

function mockResult(provider: MockProviderOptions, request: ObjectSelectionRequest): ObjectSelectionResult {
  const coverage = request.prompt.kind === 'points'
    ? ellipseCoverage(request.image.width, request.image.height, request.prompt.points[0] ?? { x: 0, y: 0 })
    : request.prompt.kind === 'point'
      ? ellipseCoverage(request.image.width, request.image.height, request.prompt.point)
      : roundedBoxCoverage(request.image.width, request.image.height, request.prompt.box)
  return {
    ok: true,
    candidate: {
      coverage,
      confidence: provider.confidence,
      source: {
        providerId: provider.id,
        model: 'mock-object-selection-v1',
        revision: request.revision,
        metadata: { prompt: request.prompt.kind },
      },
    },
  }
}

function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    function onAbort(): void {
      clearTimeout(timer)
      reject(new DOMException('Object selection aborted', 'AbortError'))
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function createMockObjectSelectionProvider(options: MockProviderOptions): ObjectSelectionProvider {
  return {
    id: options.id,
    label: options.label,
    supports: () => true,
    async select(request, signal) {
      if (options.behavior === 'fail') {
        return { ok: false, failure: { kind: 'failed', message: 'mock provider failed' } }
      }
      if (options.behavior === 'slow') {
        try {
          await abortableDelay(options.delayMs ?? 1200, signal)
        } catch {
          return { ok: false, failure: { kind: 'cancelled', message: 'cancelled' } }
        }
      }
      if (options.behavior === 'stubborn') {
        // 故意**忽略** AbortSignal：模拟不配合取消的 Provider，用于验证
        // "被替代请求的迟到 reject 不得覆盖新状态"。
        await new Promise<void>((resolve) => { setTimeout(resolve, options.delayMs ?? 1200) })
        throw new Error('mock stubborn late failure')
      }
      if (signal.aborted) return { ok: false, failure: { kind: 'cancelled', message: 'cancelled' } }
      return mockResult(options, request)
    },
  }
}

export const MOCK_OBJECT_SELECTION_PROVIDERS: readonly ObjectSelectionProvider[] = [
  createMockObjectSelectionProvider({ id: 'mock', label: 'Mock provider', confidence: 0.9, behavior: 'ok' }),
  createMockObjectSelectionProvider({ id: 'mock-low', label: 'Mock low-confidence', confidence: 0.3, behavior: 'ok' }),
  createMockObjectSelectionProvider({ id: 'mock-fail', label: 'Mock failure', confidence: 0.9, behavior: 'fail' }),
  createMockObjectSelectionProvider({ id: 'mock-slow', label: 'Mock slow', confidence: 0.9, behavior: 'slow' }),
  createMockObjectSelectionProvider({ id: 'mock-stubborn', label: 'Mock stubborn late failure', confidence: 0.9, behavior: 'stubborn' }),
]

/**
 * Playground 插件：注册 Mock Provider。
 * `?object-provider=none` 时 `enabled: false` ⇒ 不注册任何 Provider（离线路径）。
 */
export function createObjectSelectionMockPlugin(options: {
  readonly enabled?: boolean
  readonly onRegistered?: (unregisterAll: () => void) => void
} = {}): ReactEditorPlugin {
  return {
    id: 'canvasforge.playground.object-selection-mock',
    version: '1.0.0',
    setup({ registerObjectSelectionProvider }) {
      if (options.enabled === false) return undefined
      const unregisters = MOCK_OBJECT_SELECTION_PROVIDERS.map((provider) => registerObjectSelectionProvider(provider))
      options.onRegistered?.(() => { for (const unregister of [...unregisters].reverse()) unregister() })
      return () => { for (const unregister of unregisters.reverse()) unregister() }
    },
  }
}
