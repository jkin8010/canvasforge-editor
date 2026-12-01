import { createEmptyDocument } from './create-empty-document.js'
import type { EditorDocument } from './types.js'

/**
 * 由一张图片建立一份单图层文档。
 *
 * 宿主"打开图片"和编辑器内置的图片工具做的是同一件事：建资产、建图层、铺满画布。
 * 这份结构一旦在两个地方各写一遍，字段就会漂移（少一个 `blendMode`、`pivot` 写法不同），
 * 所以只在编辑器里定义一次。
 */

export interface CreateImageDocumentInput {
  /** 文档名，同时作为图层名与页签标题。 */
  readonly name: string
  /** 图片的 data URL（`data:image/png;base64,...`）。 */
  readonly data: string
  readonly mimeType: string
  readonly width: number
  readonly height: number
  /** 文档 id；缺省随机生成。 */
  readonly id?: string
  /** 画布背景；缺省白色。 */
  readonly background?: string
}

export function createImageDocument(input: CreateImageDocumentInput): EditorDocument {
  const assetId = `asset-${createId()}`
  const layerId = `layer-${createId()}`
  const width = Math.max(1, Math.round(input.width))
  const height = Math.max(1, Math.round(input.height))

  const base = createEmptyDocument({
    id: input.id ?? `image-document-${createId()}`,
    name: input.name,
    width,
    height,
    background: input.background ?? '#ffffff',
  })

  return {
    ...base,
    assets: {
      [assetId]: {
        id: assetId,
        kind: 'image',
        mimeType: input.mimeType,
        source: { kind: 'data', data: input.data },
        width,
        height,
      },
    },
    layers: {
      [layerId]: {
        id: layerId,
        type: 'image',
        name: input.name,
        parentId: null,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'source-over',
        size: { width, height },
        transform: {
          // 画布就是图片尺寸，图层铺满即可。
          x: 0,
          y: 0,
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          skewX: 0,
          skewY: 0,
          flipX: false,
          flipY: false,
          pivot: { x: 0.5, y: 0.5 },
        },
        assetId,
      },
    },
    rootLayerIds: [layerId],
  }
}

/** 优先用 crypto.randomUUID；老环境退回时间戳 + 随机数。 */
function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
