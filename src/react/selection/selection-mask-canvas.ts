import { AssetResolver } from '../../core/assets/asset-resolver.js'
import type { EditorDocument } from '../../core/index.js'
import type { SelectionDefinition } from '../../core/selection/selection-types.js'

/**
 * 把选区几何渲染成文档像素空间的掩膜画布。
 *
 * 选区有两种来源：框选得到**矢量路径**，魔棒/抠图得到**栅格资产**。像素搬运与命中
 * 判断都只关心"哪里被选中"，所以在入口处统一成一张画布——否则每个使用方都要分两种
 * 情况处理，漏一种就会出现"选框明明在，却拖不动"。
 */
/**
 * 草稿选区（拖框后尚未确认）也能当掩膜用。
 *
 * `SelectionRaster` 是每像素一个字节的覆盖度；转成 canvas 后与已确认选区走同一条
 * 后续处理，避免"草稿能用、确认才能拖"这种割裂。
 */
export function maskCanvasFromCoverage(
  raster: { width: number; height: number; coverage: Uint8Array },
  /*
   * 编码方式决定这张画布能拿来做什么：
   * - `alpha`：RGB=255、A=覆盖度。用于 canvas 合成（destination-in 裁形状）。
   * - `luminance`：RGB=覆盖度、A=255。用于**蒙版资产**——蒙版是按亮度解释的，
   *   把覆盖度放在 alpha 里，引擎读到的是一整片不透明，反相后自然挖不出洞。
   */
  encoding: 'alpha' | 'luminance' = 'alpha',
): HTMLCanvasElement | undefined {
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const context = canvas.getContext('2d')
  if (!context) return undefined
  const image = context.createImageData(raster.width, raster.height)
  for (let index = 0; index < raster.coverage.length; index += 1) {
    const value = raster.coverage[index] ?? 0
    if (encoding === 'luminance') {
      image.data[index * 4] = value
      image.data[index * 4 + 1] = value
      image.data[index * 4 + 2] = value
      image.data[index * 4 + 3] = 255
    } else {
      image.data[index * 4] = 255
      image.data[index * 4 + 1] = 255
      image.data[index * 4 + 2] = 255
      image.data[index * 4 + 3] = value
    }
  }
  context.putImageData(image, 0, 0)
  return canvas
}

export async function renderSelectionMask(
  document: EditorDocument,
  definition: SelectionDefinition | undefined,
): Promise<HTMLCanvasElement | undefined> {
  if (!definition) return undefined
  const width = Math.max(1, Math.round(document.canvas.width))
  const height = Math.max(1, Math.round(document.canvas.height))
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return undefined

  if (definition.kind === 'raster') {
    const asset = document.assets[definition.assetId]
    if (!asset) return undefined
    const resolved = await new AssetResolver().resolve(asset)
    const bitmap = await createImageBitmap(resolved.blob)
    context.drawImage(bitmap, 0, 0, width, height)
    return canvas
  }

  if (definition.kind === 'vector') {
    context.fillStyle = '#ffffff'
    context.beginPath()
    definition.path.forEach((point, index) => {
      const x = point.x * width
      const y = point.y * height
      if (index === 0) context.moveTo(x, y)
      else context.lineTo(x, y)
    })
    context.closePath()
    context.fill(definition.fillRule === 'evenodd' ? 'evenodd' : 'nonzero')
    return canvas
  }

  // composite：逐边渲染后按布尔运算合成。
  const left = await renderSelectionMask(document, definition.left)
  const right = await renderSelectionMask(document, definition.right)
  if (!left || !right) return undefined
  if (definition.operation === 'add') {
    context.drawImage(left, 0, 0)
    context.drawImage(right, 0, 0)
  } else if (definition.operation === 'subtract') {
    context.drawImage(left, 0, 0)
    context.globalCompositeOperation = 'destination-out'
    context.drawImage(right, 0, 0)
  } else {
    context.drawImage(left, 0, 0)
    context.globalCompositeOperation = 'destination-in'
    context.drawImage(right, 0, 0)
  }
  return canvas
}
