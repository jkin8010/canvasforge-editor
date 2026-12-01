import { describe, expect, it } from 'vitest'

import {
  AI_MOCK_ELLIPSE_AA,
  AI_CUTOUT_MOCK_PROVIDERS,
  createMockEllipseCoverage,
  registerMockAiCutoutProviders,
} from '../../playground/ai-cutout-mock.js'
import { AiCutoutRegistry } from '../../src/react/ai/registry.js'

/** E3-AI-01：Mock Provider 的确定性覆盖度与注册表接入。 */

describe('mock AI cutout provider', () => {
  it('produces a deterministic ellipse coverage raster', () => {
    const first = createMockEllipseCoverage(64, 48)
    const second = createMockEllipseCoverage(64, 48)
    expect(first).toEqual(second)
    expect(first).toHaveLength(64 * 48)
    // 中心覆盖度 255，角落透明，AA 带内有中间值。
    expect(first[24 * 64 + 32]).toBe(255)
    expect(first[0]).toBe(0)
    const intermediates = [...first].filter((value) => value > 0 && value < 255)
    expect(intermediates.length).toBeGreaterThan(0)
    expect(intermediates.every((value) => Number.isInteger(value))).toBe(true)
    expect(AI_MOCK_ELLIPSE_AA).toBeGreaterThan(0)
  })

  it('registers all mock providers and selects the fast one by default', () => {
    const registry = new AiCutoutRegistry()
    const unregister = registerMockAiCutoutProviders(registry)
    expect(registry.list().map((provider) => provider.id)).toEqual(['mock', 'mock-slow', 'mock-fail'])
    expect(registry.getSelected()?.id).toBe('mock')
    expect(AI_CUTOUT_MOCK_PROVIDERS.every((provider) => provider.supports({
      documentId: 'doc',
      source: { blob: new Blob(['x']), width: 8, height: 8, mimeType: 'image/png', revision: '1' },
      scope: { kind: 'mask', layerId: 'layer', sessionRevision: 0 },
    }))).toBe(true)
    unregister()
    expect(registry.list()).toHaveLength(0)
  })
})
