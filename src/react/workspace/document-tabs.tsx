import type { EditorDocument } from '../../core/index.js'

interface DocumentTabsProps {
  documents: readonly EditorDocument[]
  activeDocumentId: string
  onSelect?(documentId: string): void
  /** 关闭某个文档；宿主负责真正移除并选中相邻文档。 */
  onClose?(documentId: string): void
}

export function DocumentTabs({ documents, activeDocumentId, onSelect, onClose }: DocumentTabsProps): React.ReactNode {
  return (
    <div className="canvasforge-document-tabs" data-canvasforge-region="document-tabs">
      {documents.map((document) => (
        <div
          key={document.id}
          className="canvasforge-document-tab"
          data-active={document.id === activeDocumentId}
          data-canvasforge-document-tab={document.id}
        >
          {/*
            页签本体与关闭键分开：整块做成 button 的话，里面的 × 会成为按钮中的按钮，
            语义不合法，点起来也容易误触。
          */}
          <button
            type="button"
            className="canvasforge-document-tab-label"
            role="tab"
            aria-selected={document.id === activeDocumentId}
            onClick={() => onSelect?.(document.id)}
          >
            {document.metadata.name}
          </button>
          {onClose && (
            <button
              type="button"
              className="canvasforge-document-tab-close"
              data-canvasforge-document-close={document.id}
              aria-label={`关闭 ${document.metadata.name}`}
              title="关闭"
              onClick={(event) => {
                // 点关闭不应顺带切换文档。
                event.stopPropagation()
                onClose(document.id)
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
