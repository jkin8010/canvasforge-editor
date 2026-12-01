/**
 * M13：导出预览对话框。
 *
 * 存在的理由只有一个：让用户在**导出前**看到导出用的那个渲染器的输出。
 * 预览图与最终文件来自同一份字节（确认后直接落盘，不重新渲染），
 * 所以"看到什么就导出什么"是成立的，而不是"看起来差不多"。
 */

import { useEffect, useState } from 'react'

import { useI18n } from '../../i18n/index.js'

export interface ExportPreviewDialogProps {
  /** 渲染出来的字节；确认导出时原样落盘（PNG 或 GIF）。 */
  readonly bytes: Uint8Array
  /** 字节的 MIME；决定预览用 <img> 显示时的解码方式（GIF 会动）。 */
  readonly mimeType: string
  readonly width: number
  readonly height: number
  /** 实际参与渲染的字体文件与字重；没有文本图层时为空。 */
  readonly fontNote?: string
  readonly busy: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

export function ExportPreviewDialog(props: ExportPreviewDialogProps): React.ReactElement {
  const { t } = useI18n()
  const [url, setUrl] = useState<string | undefined>(undefined)

  useEffect(() => {
    const objectUrl = URL.createObjectURL(new Blob([props.bytes as unknown as BlobPart], { type: props.mimeType }))
    setUrl(objectUrl)
    return () => {
      URL.revokeObjectURL(objectUrl)
    }
  }, [props.bytes, props.mimeType])

  return (
    <div className="canvasforge-export-preview-overlay" data-canvasforge-export-preview-overlay>
    <div
      className="canvasforge-export-preview-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={t('editor.export.preview.title')}
      data-canvasforge-export-preview="dialog"
    >
      <header className="canvasforge-export-preview-head">
        <h3>{t('editor.export.preview.title')}</h3>
        <button
          type="button"
          className="canvasforge-export-preview-close"
          aria-label={t('editor.export.preview.cancel')}
          data-canvasforge-export-preview-action="cancel"
          onClick={props.onCancel}
        >
          ×
        </button>
      </header>

      <div className="canvasforge-export-preview-body">
        {url && (
          <img
            className="canvasforge-export-preview-image"
            src={url}
            alt={t('editor.export.preview.title')}
            data-canvasforge-export-preview-image
          />
        )}
        <p className="canvasforge-export-preview-meta" data-canvasforge-export-preview-meta>
          {props.width} × {props.height} · {(props.bytes.length / 1024).toFixed(1)} KB
        </p>
        {props.fontNote && (
          <p className="canvasforge-export-preview-note" data-canvasforge-export-preview-font>
            {props.fontNote}
          </p>
        )}
        <p className="canvasforge-export-preview-hint">{t('editor.export.preview.hint')}</p>
      </div>

      <footer className="canvasforge-export-preview-foot">
        <button
          type="button"
          className="canvasforge-export-preview-button"
          data-canvasforge-export-preview-action="cancel"
          onClick={props.onCancel}
        >
          {t('editor.export.preview.cancel')}
        </button>
        <button
          type="button"
          className="canvasforge-export-preview-button canvasforge-export-preview-button-primary"
          data-canvasforge-export-preview-action="confirm"
          disabled={props.busy}
          onClick={props.onConfirm}
        >
          {props.busy ? t('editor.export.busy') : t('editor.export.preview.confirm')}
        </button>
      </footer>
    </div>
    </div>
  )
}
