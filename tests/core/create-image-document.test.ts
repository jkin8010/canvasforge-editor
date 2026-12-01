import { describe, expect, it } from 'vitest'

import { createImageDocument } from '../../src/core/index.js'

/**
 * 打开一张图片 = 一份单图层文档。
 *
 * 这段结构以前由宿主手写（并在编辑器图片工具里另有实现），字段很容易漂移，
 * 所以把"图层铺满画布、资产与图层一一对应"钉在测试里。
 */

const data = 'data:image/png;base64,iVBORw0KGgo='

describe('createImageDocument', () => {
  it('creates one full-bleed image layer', () => {
    const document = createImageDocument({ name: '主图.png', data, mimeType: 'image/png', width: 800, height: 600 })
    expect(document.canvas).toMatchObject({ width: 800, height: 600 })
    expect(document.metadata.name).toBe('主图.png')
    expect(document.rootLayerIds).toHaveLength(1)

    const layer = document.layers[document.rootLayerIds[0]!]!
    expect(layer).toMatchObject({
      type: 'image',
      name: '主图.png',
      size: { width: 800, height: 600 },
      // 画布即图片尺寸：铺满，不缩放不偏移。
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
    })

    const asset = document.assets[(layer as { assetId: string }).assetId]!
    expect(asset).toMatchObject({ kind: 'image', mimeType: 'image/png', width: 800, height: 600 })
    expect(asset.source).toEqual({ kind: 'data', data })
  })

  it('accepts an explicit id and background', () => {
    const document = createImageDocument({
      id: 'doc-1', name: 'a', data, mimeType: 'image/jpeg', width: 10, height: 10, background: '#000000',
    })
    expect(document.id).toBe('doc-1')
    // 画布背景是 Paint 对象，不是裸色值。
    expect(document.canvas.background).toEqual({ kind: 'solid', color: '#000000' })
  })

  it('rounds fractional dimensions and never goes below one pixel', () => {
    const document = createImageDocument({ name: 'a', data, mimeType: 'image/png', width: 0.4, height: 12.6 })
    expect(document.canvas).toMatchObject({ width: 1, height: 13 })
  })
})
