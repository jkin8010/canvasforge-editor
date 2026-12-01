import type { EditorDocument } from '../../core/index.js'
import type { ViewportState } from '../../engine/types.js'

export function Guides({
  document,
  viewport,
}: {
  document: EditorDocument
  viewport: ViewportState
}): React.ReactNode {
  return (
    <div className="canvasforge-guides-overlay" aria-hidden="true">
      {document.guides.map((guide) => {
        const offset = guide.position * viewport.zoom
          + (guide.orientation === 'vertical' ? viewport.pan.x : viewport.pan.y)
        return (
          <div
            key={guide.id}
            className={`canvasforge-guide canvasforge-guide-${guide.orientation}`}
            style={guide.orientation === 'vertical' ? { left: offset } : { top: offset }}
          />
        )
      })}
    </div>
  )
}

