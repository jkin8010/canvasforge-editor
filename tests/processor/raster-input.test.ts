import { describe, expect, it, vi } from 'vitest'
import {
  ensureRasterPng,
  isPngBytes,
  RASTER_CACHE_MAX_ENTRIES,
  resolveBrowserRasterizer,
  type RasterizeToPng,
} from '../../src/processor/index.js'

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function pngBytes(tail: number[] = [1, 2, 3]): Uint8Array {
  return new Uint8Array([...PNG_SIGNATURE, ...tail])
}

const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><rect width="2" height="1" fill="white"/></svg>')

describe('processor raster input normalization', () => {
  it('detects the PNG signature', () => {
    expect(isPngBytes(pngBytes())).toBe(true)
    expect(isPngBytes(SVG_BYTES)).toBe(false)
    expect(isPngBytes(new Uint8Array([0x89, 0x50]))).toBe(false)
    expect(isPngBytes(new Uint8Array())).toBe(false)
  })

  it('short-circuits PNG payloads without touching them', async () => {
    const rasterize = vi.fn<RasterizeToPng>()
    const input = pngBytes()
    const output = await ensureRasterPng(input, { mimeType: 'image/png' }, rasterize)

    expect(output).toBe(input)
    expect(rasterize).not.toHaveBeenCalled()
  })

  it('converts a non-PNG payload through the injected rasterizer', async () => {
    const converted = pngBytes([9, 9])
    const rasterize = vi.fn<RasterizeToPng>(async () => converted)
    const output = await ensureRasterPng(SVG_BYTES, { mimeType: 'image/svg+xml', width: 2, height: 1 }, rasterize)

    expect(output).toBe(converted)
    expect(rasterize).toHaveBeenCalledWith(SVG_BYTES, { mimeType: 'image/svg+xml', width: 2, height: 1 })
  })

  it('keeps the original bytes when the rasterizer cannot decode them', async () => {
    const undecodable = vi.fn<RasterizeToPng>(async () => undefined)
    expect(await ensureRasterPng(SVG_BYTES, {}, undecodable)).toBe(SVG_BYTES)

    const failing = vi.fn<RasterizeToPng>(async () => { throw new Error('decode failed') })
    expect(await ensureRasterPng(SVG_BYTES, {}, failing)).toBe(SVG_BYTES)
  })

  it('passes bytes through unchanged when the environment cannot rasterize (node)', async () => {
    expect(resolveBrowserRasterizer()).toBeUndefined()
    expect(await ensureRasterPng(SVG_BYTES)).toBe(SVG_BYTES)
  })

  it('rejects rasterizer output that is not a PNG and keeps the original bytes', async () => {
    const notPng = vi.fn<RasterizeToPng>(async () => SVG_BYTES)
    const output = await ensureRasterPng(SVG_BYTES, {}, notPng)

    expect(output).toBe(SVG_BYTES)
    expect(notPng).toHaveBeenCalledOnce()
  })

  // --- PROC-03: 归一化结果缓存 ---------------------------------------------------------

  /** 每个用例都用**独立**的载荷/光栅化器，缓存按光栅化器实例隔离，用例之间互不污染。 */
  function uniquePayload(tag: string, size = 8): Uint8Array {
    return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" data-case="${tag}">${'x'.repeat(size)}</svg>`)
  }

  it('reuses the normalized png for identical payloads', async () => {
    const converted = pngBytes([7, 7])
    const rasterize = vi.fn<RasterizeToPng>(async () => converted)
    const payload = uniquePayload('identical')

    const cold = await ensureRasterPng(payload, { mimeType: 'image/svg+xml' }, rasterize)
    const warm = await ensureRasterPng(payload, { mimeType: 'image/svg+xml' }, rasterize)

    // 命中计数：第二次不再调用光栅化器。
    expect(rasterize).toHaveBeenCalledOnce()
    // 命中与未命中必须产出同一份字节。
    expect(warm).toEqual(cold)
    expect([...warm]).toEqual([...converted])
  })

  it('never serves a cached png after the payload content changed', async () => {
    // 光栅化结果取决于载荷内容（而不是长度），这样"命中旧缓存"会立刻表现为字节相同。
    const rasterize = vi.fn<RasterizeToPng>(async (bytes) => pngBytes([bytes[bytes.byteLength - 2]!]))
    const before = uniquePayload('content-a')
    const after = new Uint8Array(before)
    after[after.byteLength - 2] = 0x21 // 只改一个字节

    const first = await ensureRasterPng(before, {}, rasterize)
    const second = await ensureRasterPng(after, {}, rasterize)

    expect(rasterize).toHaveBeenCalledTimes(2)
    expect(first).not.toEqual(second)
  })

  it('does not conflate the same payload rasterized with different options', async () => {
    const rasterize = vi.fn<RasterizeToPng>(async () => pngBytes([5]))
    const payload = uniquePayload('options')

    await ensureRasterPng(payload, { mimeType: 'image/svg+xml', width: 10, height: 10 }, rasterize)
    await ensureRasterPng(payload, { mimeType: 'image/svg+xml', width: 20, height: 10 }, rasterize)

    expect(rasterize).toHaveBeenCalledTimes(2)
  })

  it('does not cache payloads above the size bound', async () => {
    const rasterize = vi.fn<RasterizeToPng>(async () => pngBytes([6]))
    const huge = new Uint8Array(64 * 1024 + 1)
    huge[0] = 1

    await ensureRasterPng(huge, {}, rasterize)
    await ensureRasterPng(huge, {}, rasterize)

    expect(rasterize).toHaveBeenCalledTimes(2)
  })

  it('evicts the least recently used entry once the cache is full', async () => {
    const rasterize = vi.fn<RasterizeToPng>(async (bytes) => pngBytes([bytes.byteLength % 251]))
    const payloads = Array.from({ length: RASTER_CACHE_MAX_ENTRIES + 1 }, (_, index) => uniquePayload(`lru-${index}`))

    for (const payload of payloads) await ensureRasterPng(payload, {}, rasterize)
    expect(rasterize).toHaveBeenCalledTimes(RASTER_CACHE_MAX_ENTRIES + 1)

    // 第一个条目已被淘汰 ⇒ 需要重新光栅化；最后一个仍在缓存里 ⇒ 命中。
    await ensureRasterPng(payloads[0]!, {}, rasterize)
    expect(rasterize).toHaveBeenCalledTimes(RASTER_CACHE_MAX_ENTRIES + 2)
    await ensureRasterPng(payloads[payloads.length - 1]!, {}, rasterize)
    expect(rasterize).toHaveBeenCalledTimes(RASTER_CACHE_MAX_ENTRIES + 2)
  })

  it('keeps the png short-circuit untouched by the cache', async () => {
    const rasterize = vi.fn<RasterizeToPng>(async () => pngBytes())
    const payload = pngBytes([3, 3])

    const first = await ensureRasterPng(payload, {}, rasterize)
    const second = await ensureRasterPng(payload, {}, rasterize)

    expect(first).toBe(payload)
    expect(second).toBe(payload)
    expect(rasterize).not.toHaveBeenCalled()
  })
})
