import type { AdjustmentDefinition, ClippingMask, LayerMask } from './mask-types.js'
import type { BlendMode } from './blend-modes.js'

export interface DocumentMetadata {
  name: string
  createdAt: string
  updatedAt: string
  /** Monotonic server/editor revision used by ProposedPatch optimistic concurrency. */
  revision?: number
}

export interface CanvasDefinition {
  width: number
  height: number
  background: Paint
}

export interface NormalizedPoint {
  x: number
  y: number
}

export interface LayerSize {
  width: number
  height: number
}

export interface ShapePoint {
  x: number
  y: number
}

export interface PaintStop {
  offset: number
  color: string
}

export interface SolidPaint {
  kind: 'solid'
  color: string
}

export interface LinearGradientPaint {
  kind: 'linear-gradient'
  angle: number
  stops: PaintStop[]
}

export interface RadialGradientPaint {
  kind: 'radial-gradient'
  center: NormalizedPoint
  radius: number
  stops: PaintStop[]
}

export interface PatternPaint {
  kind: 'pattern'
  assetId: string
  repeat: 'repeat' | 'repeat-x' | 'repeat-y' | 'no-repeat'
  offset: NormalizedPoint
  transform?: readonly number[]
}

export type Paint =
  | SolidPaint
  | LinearGradientPaint
  | RadialGradientPaint
  | PatternPaint

export interface Transform {
  x: number
  y: number
  scaleX: number
  scaleY: number
  rotation: number
  skewX: number
  skewY: number
  flipX: boolean
  flipY: boolean
  pivot: NormalizedPoint
}

export interface BaseLayer {
  id: string
  type: EditorLayerType
  name: string
  parentId: string | null
  visible: boolean
  locked: boolean
  opacity: number
  blendMode: BlendMode
  size: LayerSize
  transform: Transform
  mask?: LayerMask
  clipping?: ClippingMask
  adjustments?: AdjustmentDefinition[]
}

export interface ImageLayer extends BaseLayer {
  type: 'image'
  assetId: string
}

export interface TextLayer extends BaseLayer {
  type: 'text'
  text: string
  fontFamily: string
  fontSize: number
  /**
   * 字重。省略等同 400（常规）。
   *
   * 为什么是可选：老文档里没有这个字段，补默认值会改写它们的序列化结果，
   * 让「打开再保存」产生无意义的 diff。读取侧统一走 fontWeightOf()。
   */
  fontWeight?: number
  fill: Paint
  align: 'left' | 'center' | 'right' | 'justify'
}

/** 文本图层字重，缺省按 400 处理。读取侧一律走这里，避免各处各写一遍 `?? 400`。 */
export function fontWeightOf(layer: TextLayer): number {
  const value = layer.fontWeight
  return typeof value === 'number' && Number.isFinite(value) ? value : 400
}

export interface ShapeLayer extends BaseLayer {
  type: 'shape'
  /**
   * 形状种类。
   *
   * triangle / line 是给「形状工具组」用的具体类型，而不是靠 polygon + points
   * 让调用方自己算顶点——工具层只该关心"用户画了个三角形"，不该关心顶点坐标。
   */
  shape: 'rectangle' | 'ellipse' | 'triangle' | 'line' | 'polygon' | 'path'
  fill: Paint
  stroke?: Paint
  strokeWidth?: number
  radius?: number
  points?: readonly ShapePoint[]
  pathData?: string
}

export interface GroupLayer extends BaseLayer {
  type: 'group'
  childIds: string[]
}

export interface BackgroundLayer extends BaseLayer {
  type: 'background'
  fill: Paint
}

export type EditorLayer =
  | ImageLayer
  | TextLayer
  | ShapeLayer
  | GroupLayer
  | BackgroundLayer

export type EditorLayerType = EditorLayer['type']

export interface HostAssetSource {
  kind: 'host'
  id: string
}

export interface DataAssetSource {
  kind: 'data'
  data: string
}

export interface ExternalAssetSource {
  kind: 'external'
  url: string
}

/** STORAGE-01：大资产字节存 IndexedDB，文档只保留本地引用。 */
export interface LocalAssetSource {
  kind: 'local'
  store: 'indexeddb'
  key: string
  mimeType?: string
  byteSize?: number
  checksum?: string
}

export interface DocumentAsset {
  id: string
  kind: 'image' | 'font'
  mimeType: string
  source: HostAssetSource | DataAssetSource | ExternalAssetSource | LocalAssetSource
  width?: number
  height?: number
  checksum?: string
  revision?: {
    id: string
    sourceRevision?: string
    operation: string
  }
}

export interface GuideDefinition {
  id: string
  orientation: 'horizontal' | 'vertical'
  position: number
}

export interface EditorDocument {
  schemaVersion: 1
  id: string
  metadata: DocumentMetadata
  canvas: CanvasDefinition
  rootLayerIds: string[]
  layers: Record<string, EditorLayer>
  assets: Record<string, DocumentAsset>
  guides: GuideDefinition[]
  extensionData?: Record<string, unknown>
}

export interface CreateEmptyDocumentInput {
  id: string
  name: string
  width: number
  height: number
  background?: string
  now?: string
}
