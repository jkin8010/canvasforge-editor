export type EngineCapabilityId = string

/** CUT-07-BACKDROP-01：仅视图的背景检查模式（不写文档/History）。 */
export type BackgroundPreviewMode = 'document' | 'transparent' | 'black' | 'white' | 'custom-color' | 'custom-image'

export interface BackgroundPreviewOptions {
  readonly color?: string
  readonly imageDataUrl?: string
  readonly imageWidth?: number
  readonly imageHeight?: number
}

export const DEFAULT_BACKGROUND_PREVIEW: BackgroundPreviewMode = 'document'

export const BACKGROUND_PREVIEW_MODES: readonly BackgroundPreviewMode[] = ['document', 'transparent', 'black', 'white', 'custom-color', 'custom-image']

export interface Point {
  x: number
  y: number
}

export interface ViewportState {
  zoom: number
  pan: Point
}

export interface CanvasSize {
  width: number
  height: number
}

export interface HitTestResult {
  layerId: string
  point: Point
}

export type DocumentPathSegment = string | number

export type DocumentPatch =
  | {
      op: 'add' | 'replace'
      path: readonly DocumentPathSegment[]
      value: unknown
    }
  | {
      op: 'remove'
      path: readonly DocumentPathSegment[]
    }

export interface ExportOptions {
  format: 'image/png' | 'image/jpeg' | 'image/webp'
  quality?: number
  multiplier?: number
}

/**
 * 编辑器的 resize 模式：`size` 以宽高驱动（Text 在既有字号下重排），`scale`
 * 施加非破坏性的 transform scale。用户用 Shift+Z 显式切换，默认 `size`。
 */
export type ResizeMode = 'size' | 'scale'

export const DEFAULT_RESIZE_MODE: ResizeMode = 'size'

export interface EngineEventMap {
  resizeModeChanged: { mode: ResizeMode }
  selectionChanged: { layerIds: readonly string[] }
  viewportChanged: ViewportState
  interactionStarted: {
    mode: 'move' | 'resize' | 'rotate' | 'skew'
    layerIds: readonly string[]
  }
  interactionCommitted: { patches: readonly DocumentPatch[]; label?: string }
  error: { error: unknown }
}
