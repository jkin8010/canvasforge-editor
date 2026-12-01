import type { EditorDocument } from '../core/index.js'
import type { EditorEngine } from './contract.js'
import type { BackgroundPreviewMode } from './types.js'
import { DEFAULT_BACKGROUND_PREVIEW } from './types.js'

/**
 * CUT-07-BACKDROP-01：背景预览的纯映射（引擎/React 共用）。
 *
 * - `document`：用文档画布背景（与渲染器 `paintColor` 同口径：非 solid 一律黑）；
 * - `transparent`：隐藏背景 Rect（引擎画布该区域透明，露出下层 CSS 棋盘）；
 * - `black` / `white`：纯黑/纯白可见。
 *
 * 仅视图状态：不产生任何 DocumentPatch，不进入文档/History。
 */
export interface BackgroundPreviewFill {
  readonly visible: boolean
  readonly fill: string
}

export function documentBackgroundFill(background: EditorDocument['canvas']['background']): string {
  return background.kind === 'solid' && background.color ? background.color : '#000000'
}

export function resolveBackgroundPreviewFill(
  mode: BackgroundPreviewMode,
  background: EditorDocument['canvas']['background'],
): BackgroundPreviewFill {
  if (mode === 'transparent' || mode === 'custom-color' || mode === 'custom-image') return { visible: false, fill: 'transparent' }
  if (mode === 'black') return { visible: true, fill: '#000000' }
  if (mode === 'white') return { visible: true, fill: '#ffffff' }
  return { visible: true, fill: documentBackgroundFill(background) }
}

/** 只调用引擎的可选视图方法（引擎不支持时安全忽略）。 */
export function applyBackgroundPreview(
  engine: Pick<EditorEngine, 'setBackgroundPreview'> | null | undefined,
  mode: BackgroundPreviewMode,
): void {
  engine?.setBackgroundPreview?.(mode)
}

/** 透明棋盘层是否可见（仅 transparent 模式）。 */
export function isTransparentBackdrop(mode: BackgroundPreviewMode): boolean {
  return mode === 'transparent'
}

/** 默认模式（editor-provider 初始化使用）。 */
export function initialBackgroundPreview(): BackgroundPreviewMode {
  return DEFAULT_BACKGROUND_PREVIEW
}
