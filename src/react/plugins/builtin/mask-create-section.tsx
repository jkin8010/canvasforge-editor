import { useRef } from 'react'

import { useI18n } from '../../../i18n/index.js'

/**
 * 蒙版面板 · 生成分类。
 *
 * "从无到有得到一张蒙版"的两条路：按背景色键控算一张，或直接上传一张图片。
 * 这里只负责呈现；计算与文档写入仍由面板持有（它们依赖处理器、历史与目标校验）。
 */
export interface MaskCreateSectionProps {
  /** 图层已经有蒙版时，纯色键控不再适用（它只用于从零生成）。 */
  readonly hasMask: boolean
  readonly processing: boolean
  readonly canSolidKey: boolean
  readonly solidKeyColor: string
  readonly solidKeyThreshold: number
  readonly solidKeySoftness: number
  readonly onSolidKeyColorChange: (value: string) => void
  readonly onSolidKeyThresholdChange: (value: number) => void
  readonly onSolidKeySoftnessChange: (value: number) => void
  readonly onApplySolidKey: () => void
  readonly uploadBusy: boolean
  readonly onUploadFile: (file: File) => void
}

export function MaskCreateSection({
  hasMask,
  processing,
  canSolidKey,
  solidKeyColor,
  solidKeyThreshold,
  solidKeySoftness,
  onSolidKeyColorChange,
  onSolidKeyThresholdChange,
  onSolidKeySoftnessChange,
  onApplySolidKey,
  uploadBusy,
  onUploadFile,
}: MaskCreateSectionProps): React.ReactNode {
  const { t } = useI18n()
  const uploadRef = useRef<HTMLInputElement | null>(null)

  return (
    <>
      <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.upload')}</h3>
      <div className="canvasforge-property-actions">
        <button type="button" data-canvasforge-mask-action="upload-image" disabled={uploadBusy} onClick={() => uploadRef.current?.click()}>
          {uploadBusy ? t('panel.canvasforge.builtin.masks.upload.busy') : t('panel.canvasforge.builtin.masks.upload.action')}
        </button>
        <input
          ref={uploadRef}
          type="file"
          accept="image/*"
          hidden
          data-canvasforge-mask-upload-input
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onUploadFile(file)
          }}
        />
      </div>
      <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.masks.upload.hint')}</p>

      {!hasMask && (
        <>
          <h3 className="canvasforge-properties-section-title">{t('panel.canvasforge.builtin.masks.section.solidKey')}</h3>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.background')}</label>
            <input type="color" value={solidKeyColor} onChange={(event) => onSolidKeyColorChange(event.target.value)} />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.threshold')}</label>
            <input
              className="canvasforge-number-input"
              type="number"
              min={0}
              max={441}
              value={solidKeyThreshold}
              onChange={(event) => onSolidKeyThresholdChange(Number(event.target.value))}
            />
          </div>
          <div className="canvasforge-property-row">
            <label className="canvasforge-property-label">{t('panel.canvasforge.builtin.masks.field.softness')}</label>
            <input
              className="canvasforge-number-input"
              type="number"
              min={0}
              max={441}
              value={solidKeySoftness}
              onChange={(event) => onSolidKeySoftnessChange(Number(event.target.value))}
            />
          </div>
          <button type="button" disabled={!canSolidKey || processing} onClick={onApplySolidKey}>
            {processing ? t('panel.canvasforge.builtin.masks.action.processing') : t('panel.canvasforge.builtin.masks.action.applySolidKey')}
          </button>
        </>
      )}
    </>
  )
}
