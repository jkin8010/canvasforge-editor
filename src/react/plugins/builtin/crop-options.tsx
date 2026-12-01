import { useEffect } from 'react'
import { useI18n } from '../../../i18n/index.js'
import { useEditor } from '../../editor/editor-context.js'
import { constrainCropRectToAspect, createCropPatches, type CropRect } from '../../crop/crop-document.js'
import { createTrimPatches, readTrim } from '../../crop/trim-document.js'

/**
 * 这个按键是否属于菜单栏自己的激活语义（回车/空格）。
 *
 * 本组件的监听在 window 捕获阶段，会先于菜单项的 click 跑：菜单里按回车若不在这里让开，
 * 执行的就是破坏性的『应用裁切』，而不是被聚焦的那一项。
 * 只让开回车与空格——Esc 必须继续落到取消裁切/退出 Trim，因为菜单收起后焦点还在菜单按钮上。
 */
export function defersToMenuBar(event: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  if (event.key !== 'Enter' && event.key !== ' ') return false
  const target = event.target
  return target instanceof Element && target.closest('.canvasforge-menu-bar') !== null
}

/** CUT-07：裁切参数栏（X/Y/宽/高、比例锁定、应用/取消、Enter/Esc）。 */
export function CropToolOptions(): React.ReactNode {
  const { t } = useI18n()
  const {
    document,
    cropFrame,
    setCropFrame,
    cropAspectRatio,
    setCropAspectRatio,
    cropNoticeKey,
    applyCrop,
    cancelCrop,
    trimEditing,
    setTrimEditing,
    trimNoticeKey,
    applyTrim,
    clearTrim,
    convertTrim,
  } = useEditor()
  const canvas = document.canvas
  const frame = cropFrame
  const displayed: CropRect = frame ?? { x: 0, y: 0, width: canvas.width, height: canvas.height }
  const savedTrim = readTrim(document)
  const patch = frame ? createCropPatches(document, frame) : null
  const canApply = patch?.applied === true
  const notice = cropNoticeKey
    ?? (frame && patch && !patch.applied
      ? (patch.reason === 'in-place' ? 'tool.canvasforge.builtin.crop.inPlace' : 'tool.canvasforge.builtin.crop.invalid')
      : null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      /*
       * 菜单栏里的回车/空格属于「激活菜单项」，不是「应用裁切」。
       * 这里是 window 捕获阶段，会先于菜单项的 click 跑，所以必须自己让开——
       * 否则键盘用户打开 Edit 菜单按回车，执行的是破坏性的裁切而不是 Undo。
       *
       * 只让开这两个键：菜单收起后 MenuBar 会把焦点还给菜单按钮，此时焦点仍在
       * .canvasforge-menu-bar 里，Escape 必须继续落到下面的「取消裁切/退出 Trim」，
       * 否则键盘用户关掉菜单后再按 Esc 就彻底没反应了。
       */
      if (defersToMenuBar(event)) return
      if (trimEditing) {
        if (event.key === 'Enter') {
          event.preventDefault()
          void applyTrim()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setTrimEditing(false)
          setCropFrame(null)
        }
        return
      }
      if (!cropFrame) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void applyCrop()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        cancelCrop()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [applyCrop, applyTrim, cancelCrop, cropFrame, setCropFrame, setTrimEditing, trimEditing])

  const updateField = (field: keyof CropRect, raw: string): void => {
    const value = Number(raw)
    if (!Number.isFinite(value)) return
    if (!frame) {
      setCropFrame({ ...displayed, [field]: field === 'width' || field === 'height' ? Math.max(1, value) : value })
      return
    }
    setCropFrame({
      ...frame,
      [field]: field === 'width' || field === 'height' ? Math.max(1, value) : value,
    })
  }

  const aspectValue = cropAspectRatio === null
    ? 'free'
    : cropAspectRatio === 1
      ? '1:1'
      : Math.abs(cropAspectRatio - 16 / 9) < 1e-6
        ? '16:9'
        : Math.abs(cropAspectRatio - 4 / 3) < 1e-6
          ? '4:3'
          : '3:2'

  return (
    <div className="canvasforge-crop-options" data-canvasforge-region="crop-options" role="group" aria-label={t('tool.canvasforge.builtin.crop.label')}>
      <label className="canvasforge-selection-options-field">
        <span>X</span>
        <input type="number" data-canvasforge-crop-field="x" value={displayed.x} onChange={(event) => updateField('x', event.target.value)} />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>Y</span>
        <input type="number" data-canvasforge-crop-field="y" value={displayed.y} onChange={(event) => updateField('y', event.target.value)} />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.crop.width')}</span>
        <input type="number" min={1} data-canvasforge-crop-field="width" value={displayed.width} onChange={(event) => updateField('width', event.target.value)} />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.crop.height')}</span>
        <input type="number" min={1} data-canvasforge-crop-field="height" value={displayed.height} onChange={(event) => updateField('height', event.target.value)} />
      </label>
      <label className="canvasforge-selection-options-field">
        <span>{t('tool.canvasforge.builtin.crop.aspect')}</span>
        <select
          data-canvasforge-crop-aspect
          value={aspectValue}
          onChange={(event) => {
            const value = event.target.value
            const ratio = value === 'free' ? null : value === '1:1' ? 1 : value === '16:9' ? 16 / 9 : value === '4:3' ? 4 / 3 : 3 / 2
            setCropAspectRatio(ratio)
            // 切换比例时立即把已有裁切框调整为该比例（中心不动、夹在画布内）。
            if (ratio !== null && frame) {
              setCropFrame(constrainCropRectToAspect({ rect: frame, aspect: ratio, canvas }))
            }
          }}
        >
          <option value="free">{t('tool.canvasforge.builtin.crop.aspectFree')}</option>
          <option value="1:1">{t('tool.canvasforge.builtin.crop.aspectSquare')}</option>
          <option value="16:9">{t('tool.canvasforge.builtin.crop.aspect16x9')}</option>
          <option value="4:3">{t('tool.canvasforge.builtin.crop.aspect4x3')}</option>
          <option value="3:2">{t('tool.canvasforge.builtin.crop.aspect3x2')}</option>
        </select>
      </label>
      <div className="canvasforge-selection-options-actions">
        <button
          type="button"
          data-canvasforge-crop-action="apply"
          disabled={!canApply}
          onClick={() => { void applyCrop() }}
        >
          {t('tool.canvasforge.builtin.crop.apply')}
        </button>
        <button
          type="button"
          data-canvasforge-crop-action="cancel"
          disabled={!frame}
          onClick={cancelCrop}
        >
          {t('tool.canvasforge.builtin.crop.cancel')}
        </button>
      </div>
      <div className="canvasforge-selection-options-group" data-canvasforge-trim-options role="group" aria-label={t('tool.canvasforge.builtin.crop.trim')}>
        <button
          type="button"
          data-canvasforge-trim-toggle
          aria-pressed={trimEditing}
          className={trimEditing ? 'canvasforge-selection-operation is-active' : 'canvasforge-selection-operation'}
          onClick={() => {
            if (trimEditing) {
              setTrimEditing(false)
              setCropFrame(null)
              return
            }
            // 已有 Trim 时从已保存区域开始编辑；否则留空，第一次拖拽直接绘制新草稿
            // （避免"初始化成整幅画布后任何拖拽都变成移动框"）。
            setCropFrame(readTrim(document) ?? null)
            setTrimEditing(true)
          }}
        >
          {t('tool.canvasforge.builtin.crop.trim')}
        </button>
        {(() => {
          const trimDraft = trimEditing ? (frame ?? displayed) : (savedTrim ?? { x: 0, y: 0, width: canvas.width, height: canvas.height })
          const trimPatch = trimEditing ? createTrimPatches(document, trimDraft) : null
          const trimValid = trimPatch?.applied === true
          const trimDisplayed = trimEditing ? trimDraft : (savedTrim ?? { x: 0, y: 0, width: 0, height: 0 })
          const updateTrimField = (field: keyof CropRect, raw: string): void => {
            if (!trimEditing) return
            const value = Number(raw)
            if (!Number.isFinite(value)) return
            const base = frame ?? trimDisplayed
            setCropFrame({ ...base, [field]: field === 'width' || field === 'height' ? Math.max(1, value) : value })
          }
          return (
            <>
              {(['x', 'y', 'width', 'height'] as const).map((field) => (
                <label className="canvasforge-selection-options-field" key={`trim-${field}`}>
                  <span>{field === 'x' ? 'X' : field === 'y' ? 'Y' : field === 'width' ? t('tool.canvasforge.builtin.crop.width') : t('tool.canvasforge.builtin.crop.height')}</span>
                  <input
                    type="number"
                    min={field === 'width' || field === 'height' ? 1 : undefined}
                    data-canvasforge-trim-field={field}
                    value={trimDisplayed[field]}
                    disabled={!trimEditing}
                    onChange={(event) => updateTrimField(field, event.target.value)}
                  />
                </label>
              ))}
              <div className="canvasforge-selection-options-actions">
                <button type="button" data-canvasforge-trim-action="apply" disabled={!trimValid} onClick={() => { void applyTrim() }}>
                  {t('tool.canvasforge.builtin.crop.trimApply')}
                </button>
                <button type="button" data-canvasforge-trim-action="clear" disabled={!savedTrim} onClick={() => { void clearTrim() }}>
                  {t('tool.canvasforge.builtin.crop.trimClear')}
                </button>
                <button
                  type="button"
                  data-canvasforge-trim-action="convert"
                  disabled={!(trimValid || (!trimEditing && savedTrim !== undefined))}
                  onClick={() => { void convertTrim() }}
                >
                  {t('tool.canvasforge.builtin.crop.trimConvert')}
                </button>
              </div>
              {trimEditing && trimPatch && !trimPatch.applied && (
                <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-trim-notice>
                  {t(trimPatch.reason === 'in-place'
                    ? 'tool.canvasforge.builtin.crop.trimInPlace'
                    : 'tool.canvasforge.builtin.crop.trimInvalid')}
                </span>
              )}
              {trimNoticeKey && (
                <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-trim-notice>
                  {t(trimNoticeKey)}
                </span>
              )}
              {!savedTrim && !trimEditing && (
                <span className="canvasforge-selection-options-hint" data-canvasforge-trim-hint>
                  {t('tool.canvasforge.builtin.crop.trimHint')}
                </span>
              )}
            </>
          )
        })()}
      </div>
      {!frame && (
        <span className="canvasforge-selection-options-hint" data-canvasforge-crop-hint>
          {t('tool.canvasforge.builtin.crop.hint')}
        </span>
      )}
      {notice && (
        <span className="canvasforge-selection-options-notice" role="alert" data-canvasforge-crop-notice>
          {t(notice)}
        </span>
      )}
      {/* 键盘说明并进主提示，避免这一行尾部堆三段文字把控件挤出去。 */}
    </div>
  )
}
