import { useRef, useState } from 'react'

import type { EditorDocument } from '../../core/index.js'
import { useI18n } from '../../i18n/index.js'
import { BUILTIN_TEXTURE_ASSET_ID, BUILTIN_TEXTURE_REVISION, BUILTIN_TEXTURE_SIZE } from './builtin-texture.js'
import {
  MAX_TEXTURE_BYTES,
  MAX_TEXTURE_PIXELS,
  listTextureAssets,
  prepareTextureFile,
  type TextureAssetOption,
} from './texture-asset-picker.js'

/**
 * 贴图纹理选择面板（TEX-01 产品化）。
 *
 * 两种来源：文档已有位图资产、本地文件导入。纯受控：选好后回调一个
 * `{ assetId, dataUrl? }`，由调用方负责把资产注册进文档并开启会话。
 *
 * 失败提示**按原因区分**（类型/体积/像素数/解码），不要把四种问题都显示成"导入失败"。
 */
export interface TexturePickerSelection {
  readonly assetId: string
  readonly revision: string
  /** 本地导入时需要写进文档的 data URL；选择已有资产时为 undefined。 */
  readonly dataUrl?: string
}

export interface TexturePickerProps {
  readonly document: unknown
  readonly excludeAssetId?: string
  readonly builtinAssetIds?: readonly string[]
  readonly onPick: (selection: TexturePickerSelection) => void
  readonly onCancel: () => void
}

export function TexturePicker({
  document,
  excludeAssetId,
  builtinAssetIds,
  onPick,
  onCancel,
}: TexturePickerProps): React.ReactNode {
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const assets: readonly TextureAssetOption[] = listTextureAssets(
    document as EditorDocument,
    {
      ...(excludeAssetId ? { excludeAssetId } : {}),
      ...(builtinAssetIds ? { builtinAssetIds } : {}),
      // 内置纹理**始终**作为候选：文档里可能只有主体一个资产，排除后列表为空，
      // 用户就没有任何可用的起点。它同时也是验收与演示的默认项。
      extraAssets: [{
        assetId: BUILTIN_TEXTURE_ASSET_ID,
        label: t('editor.texture.picker.builtinLabel', { size: BUILTIN_TEXTURE_SIZE }),
        width: BUILTIN_TEXTURE_SIZE,
        height: BUILTIN_TEXTURE_SIZE,
        revision: BUILTIN_TEXTURE_REVISION,
        builtin: true,
      }],
    },
  )

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const assetId = `texture-${Date.now()}`
      const prepared = await prepareTextureFile(file, { assetId, label: file.name })
      if (!prepared.ok) {
        // 像素超限时给出**可执行**的建议尺寸，而不只是"太大了"。
        if (prepared.reason === 'too-many-pixels' && prepared.suggestion && prepared.actual) {
          setError(t('editor.texture.import.tooManyPixelsDetail', {
            width: prepared.actual.width,
            height: prepared.actual.height,
            maxWidth: prepared.suggestion.width,
            maxHeight: prepared.suggestion.height,
            limit: MAX_TEXTURE_PIXELS.toLocaleString(),
          }))
        } else {
          setError(t(`editor.texture.import.${prepared.reason}`))
        }
        return
      }
      onPick({ assetId, revision: prepared.asset.revision, dataUrl: prepared.dataUrl })
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div
      className="canvasforge-texture-picker"
      data-canvasforge-region="texture-picker"
      role="dialog"
      aria-label={t('editor.texture.picker.title')}
    >
      <p className="canvasforge-texture-picker-hint">{t('editor.texture.picker.hint')}</p>

      {assets.length === 0 ? (
        <p className="canvasforge-placeholder-text" data-canvasforge-texture-picker-empty>{t('editor.texture.picker.empty')}</p>
      ) : (
        <ul className="canvasforge-texture-picker-list">
          {assets.map((asset) => (
            <li key={asset.assetId}>
              <button
                type="button"
                data-canvasforge-texture-pick={asset.assetId}
                disabled={busy}
                onClick={() => onPick({ assetId: asset.assetId, revision: asset.revision })}
              >
                <span>{asset.label}</span>
                {asset.builtin && <small>{t('editor.texture.picker.builtin')}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className="canvasforge-texture-picker-import">
        <span>{t('editor.texture.picker.importLabel')}</span>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          data-canvasforge-texture-import
          disabled={busy}
          onChange={(event) => { void handleFile(event.currentTarget.files?.[0]) }}
        />
        <small>{t('editor.texture.picker.sizeHint', { size: MAX_TEXTURE_BYTES / 1024 / 1024 })}</small>
      </label>

      {error && (
        <p className="canvasforge-selection-options-error" role="alert" data-canvasforge-texture-picker-error>{error}</p>
      )}

      <div className="canvasforge-selection-options-actions">
        <button type="button" data-canvasforge-texture-picker-cancel onClick={onCancel}>
          {t('editor.texture.cancel')}
        </button>
      </div>
    </div>
  )
}