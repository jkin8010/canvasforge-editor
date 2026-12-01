import type { BackgroundPreviewMode, BackgroundPreviewOptions, ViewportState } from '../../engine/types.js'

/** CUT-EXPORT-02：自定义换底画布预览（与导出 applyExportBackground 同源的 color/cover 语义）。 */
export function BackdropCustom({
  mode,
  options,
  viewport,
  canvas,
}: {
  readonly mode: BackgroundPreviewMode
  readonly options: BackgroundPreviewOptions | undefined
  readonly viewport: ViewportState
  readonly canvas: { readonly width: number; readonly height: number }
}): React.ReactNode {
  if (mode !== 'custom-color' && mode !== 'custom-image') return null
  const width = Math.max(0, canvas.width * viewport.zoom)
  const height = Math.max(0, canvas.height * viewport.zoom)
  return (
    <div
      className="canvasforge-backdrop-custom"
      data-canvasforge-region="backdrop-custom"
      data-canvasforge-backdrop-kind={mode}
      aria-hidden="true"
      style={{
        left: viewport.pan.x,
        top: viewport.pan.y,
        width,
        height,
        backgroundColor: mode === 'custom-color' ? (options?.color ?? '#ffffff') : undefined,
        backgroundImage: mode === 'custom-image' && options?.imageDataUrl ? `url("${options.imageDataUrl}")` : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    />
  )
}
