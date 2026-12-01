import { describe, expect, it } from 'vitest'

import {
  drawEdgePreview,
  EDGE_PREVIEW_MODES,
  type EdgePreviewMode,
} from '../../src/react/plugins/builtin/edge-preview.js'

/**
 * EDGE-REFINE-03：Refine Edge 预览绘制的几何/绘制 golden。
 * 断言用**记录下来的 canvas 调用**（ROI 裁剪、落笔范围、alpha 序列），不依赖真实渲染。
 */

const ROI = { x: 10, y: 20, width: 64, height: 48 }

function recordingContext() {
  const ops: { op: string; args: unknown[]; alpha: number; fillStyle: string }[] = []
  let alpha = 1
  let fillStyle = ''
  const context = {
    get globalAlpha() { return alpha },
    set globalAlpha(value: number) { alpha = value; ops.push({ op: 'alpha', args: [value], alpha: value, fillStyle }) },
    get fillStyle() { return fillStyle },
    set fillStyle(value: string) { fillStyle = value },
    save() { ops.push({ op: 'save', args: [], alpha, fillStyle }) },
    restore() { ops.push({ op: 'restore', args: [], alpha, fillStyle }) },
    beginPath() { ops.push({ op: 'beginPath', args: [], alpha, fillStyle }) },
    rect(...args: unknown[]) { ops.push({ op: 'rect', args, alpha, fillStyle }) },
    clip() { ops.push({ op: 'clip', args: [], alpha, fillStyle }) },
    drawImage(...args: unknown[]) { ops.push({ op: 'drawImage', args, alpha, fillStyle }) },
    fillRect(...args: unknown[]) { ops.push({ op: 'fillRect', args, alpha, fillStyle }) },
  }
  return { context: context as unknown as CanvasRenderingContext2D, ops }
}

const image = { width: 64, height: 48 } as unknown as HTMLImageElement

function draw(mode: EdgePreviewMode) {
  const { context, ops } = recordingContext()
  drawEdgePreview(context, image, ROI, mode, 2)
  return ops
}

describe('Refine Edge preview modes (onion skin)', () => {
  it('exposes onion-skin alongside the existing preview modes', () => {
    expect(EDGE_PREVIEW_MODES).toEqual(['overlay', 'black-white', 'transparent', 'onion-skin'])
  })

  it('clips onion-skin painting to the ROI so nothing is drawn outside it', () => {
    const ops = draw('onion-skin')
    const rect = ops.find((entry) => entry.op === 'rect')!
    expect(rect.args).toEqual([ROI.x, ROI.y, ROI.width, ROI.height])
    expect(ops.some((entry) => entry.op === 'clip')).toBe(true)
    // 落笔只发生在 ROI 内：drawImage 在 ROI 原点，fillRect 覆盖 ROI 且与 ROI 完全一致。
    const draws = ops.filter((entry) => entry.op === 'drawImage' || entry.op === 'fillRect')
    expect(draws.length).toBeGreaterThan(0)
    for (const entry of draws) {
      if (entry.op === 'drawImage') expect(entry.args.slice(1)).toEqual([ROI.x, ROI.y])
      else expect(entry.args).toEqual([ROI.x, ROI.y, ROI.width, ROI.height])
    }
  })

  it('keeps the original layer visible by painting the matte through translucency', () => {
    const ops = draw('onion-skin')
    const alphas = ops.filter((entry) => entry.op === 'alpha').map((entry) => entry.alpha)
    // 1 → 0.68（半透明 matte）→ 0.3（品红淡叠）→ 1（复位）。
    expect(alphas).toEqual([0.68, 0.3, 1])
    const drawImage = ops.find((entry) => entry.op === 'drawImage')!
    expect(drawImage.alpha).toBe(0.68)
    // 对比 black-white：不透明黑底先盖住原图（onion-skin 不这样做）。
    const blackWhite = draw('black-white')
    expect(blackWhite.some((entry) => entry.op === 'fillRect' && entry.fillStyle === '#000000' && entry.alpha === 1)).toBe(true)
    expect(ops.some((entry) => entry.op === 'fillRect' && entry.fillStyle === '#000000')).toBe(false)
  })
})
