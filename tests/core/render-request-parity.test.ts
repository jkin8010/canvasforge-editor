/**
 * 同步与异步渲染请求构造器必须给出同一份结果。
 *
 * 来自对抗性审查（OCR baseline，2026-12-01）的一条 high：异步版漏传了多边形的
 * `points` 与线段的 `strokeWidth`，同一份文档走 MCP（异步，带资产生成）与走同步路径
 * 会渲染成不同图形——多边形丢顶点、线段丢线宽。
 */
import { describe, expect, it } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import { buildRenderRequest, buildRenderRequestAsync } from '../../src/core/render/render-request.js'
import type { ShapeLayer } from '../../src/core/document/types.js'

function documentWithShape(shape: ShapeLayer['shape'], extra: Partial<ShapeLayer> = {}) {
  const base = createEmptyDocument({
    id: 'doc-parity', name: 'parity', width: 100, height: 80,
    background: '#ffffff', now: '2026-12-01T00:00:00.000Z',
  })
  const layer: ShapeLayer = {
    id: 'shape-1',
    type: 'shape',
    name: 'shape',
    shape,
    fill: { kind: 'solid', color: '#00ff00', opacity: 1 },
    opacity: 1,
    visible: true,
    transform: { x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    size: { width: 40, height: 40 },
    ...extra,
  } as ShapeLayer
  return { ...base, layers: { ...base.layers, [layer.id]: layer }, rootLayerIds: [layer.id] }
}

describe('render request builder parity', () => {
  it('passes polygon vertices in both builders', async () => {
    const document = documentWithShape('polygon')
    const sync = buildRenderRequest(document as never)
    const asyncResult = await buildRenderRequestAsync(document as never)
    expect(sync.request?.layers).toEqual(asyncResult.request?.layers)
    const layer = sync.request?.layers[0] as { points?: number[] }
    expect(layer.points?.length).toBe(12) // 正六边形：6 个顶点 × 2 坐标
  })

  it('passes line stroke width in both builders', async () => {
    const document = documentWithShape('line', { strokeWidth: 3 })
    const sync = buildRenderRequest(document as never)
    const asyncResult = await buildRenderRequestAsync(document as never)
    expect(sync.request?.layers).toEqual(asyncResult.request?.layers)
    const layer = sync.request?.layers[0] as { strokeWidth?: number }
    expect(layer.strokeWidth).toBe(3)
  })

  it('keeps the same background in both builders', async () => {
    const document = documentWithShape('rectangle')
    const sync = buildRenderRequest(document as never)
    const asyncResult = await buildRenderRequestAsync(document as never)
    expect(sync.request?.background).toEqual(asyncResult.request?.background)
  })
})