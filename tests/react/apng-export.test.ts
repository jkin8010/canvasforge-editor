import { describe, expect, it, vi } from 'vitest'

import { RustWasmImageProcessor, type ProcessorCapability, type ProcessorSource, type RustWasmProcessorBackend } from '../../src/processor/index.js'
import { apngLoopSelectionToCount, safeApngFileName } from '../../src/react/apng-export.js'

/** E6-APNG-04：loop 映射 / 安全文件名 / apng-export 能力。 */

const source: ProcessorSource = { blob: new Blob(['apng'], { type: 'image/png' }), width: 80, height: 60, mimeType: 'image/png' }

describe('apng export helpers', () => {
  it('maps loop selections to Rust loopCount', () => {
    expect(apngLoopSelectionToCount('keep')).toBeUndefined()
    expect(apngLoopSelectionToCount('infinite')).toBe(0)
    expect(apngLoopSelectionToCount('1')).toBe(1)
    expect(apngLoopSelectionToCount('2')).toBe(2)
    expect(apngLoopSelectionToCount('3')).toBe(3)
    expect(apngLoopSelectionToCount('5')).toBe(5)
  })

  it('sanitizes download file names and enforces .png', () => {
    expect(safeApngFileName('APNG · frames')).toBe('APNG · frames.png')
    expect(safeApngFileName('bad/name:*?.png')).toBe('bad-name---.png')
    expect(safeApngFileName('   ')).toBe('animation.png')
    expect(safeApngFileName('x'.repeat(200))).toHaveLength(124) // 120 + '.png'
    expect(safeApngFileName('already.apng')).toBe('already.png')
  })
})

describe('ImageProcessor apng-export capability', () => {
  function backend(capabilities: ProcessorCapability[]): RustWasmProcessorBackend {
    return {
      version: 'test', capabilities: new Set(capabilities), initialize: vi.fn(),
      process: vi.fn(async () => ({ assetId: 'a', blob: new Blob(['{}'], { type: 'application/json' }), width: 80, height: 60, mimeType: 'application/json' })),
      export: vi.fn(async () => new Blob()), dispose: vi.fn(),
    }
  }

  it('rejects missing capability', async () => {
    const unsupported = new RustWasmImageProcessor(backend(['apng-frames']))
    await unsupported.initialize()
    await expect(unsupported.apngExport!({ source })).rejects.toMatchObject({ code: 'UNSUPPORTED', capability: 'apng-export' })
  })
})
