import { useState } from 'react'

import type { LocalWarpPoint } from '../../core/index.js'
import { useI18n } from '../../i18n/index.js'
import { hasTextureChange, type TextureSessionState } from './texture-session.js'

/**
 * 对象贴图属性栏（TEX-01）。
 *
 * 纯受控组件：不持有草稿、不调 reducer，状态机仍在 `texture-session.ts`。
 * 与 Warp 属性栏保持同一套交互约定与测试钩子风格。
 */
export interface TextureOptionsBarProps {
  readonly state: TextureSessionState
  readonly onChangeProjection: (projection: 'plane' | 'quad' | 'mesh') => void
  /** 网格模式的行列密度变更。 */
  readonly onChangeMeshGrid?: (columns: number, rows: number) => void
  readonly onChangePlane: (patch: { offset?: LocalWarpPoint; scale?: LocalWarpPoint; rotation?: number }) => void
  readonly onChangeOpacity: (opacity: number) => void
  readonly onChangeBlendMode: (blendMode: 'normal' | 'multiply') => void
  /** 可选的遮挡 Mask 资产（来自图层已有的蒙版）。空数组时只显示"不限制"。 */
  readonly maskOptions?: readonly { readonly assetId: string; readonly label: string }[]
  readonly onChangeMask?: (maskAssetId: string | undefined) => void
  readonly onReset: () => void
  readonly onApply: () => void
  readonly onCancel: () => void
}

/** 数值输入解析：空串/非法值返回 `undefined`，不把 `Number('') === 0` 当成合法输入。 */
function parseNumber(value: string): number | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function TextureOptionsBar({
  state,
  onChangeProjection,
  onChangePlane,
  onChangeOpacity,
  onChangeBlendMode,
  maskOptions = [],
  onChangeMask,
  onReset,
  onApply,
  onCancel,
}: TextureOptionsBarProps): React.ReactNode {
  const { t } = useI18n()
  const editing = state.status === 'editing' && state.draft !== null
  const busy = state.status === 'applying'
  const draft = state.draft
  const canApply = editing && hasTextureChange(state)

  // 数值输入的本地草稿：允许暂时清空重输，只有解析成功才上抛。
  const [offsetX, setOffsetX] = useState<string | null>(null)
  const [offsetY, setOffsetY] = useState<string | null>(null)
  const [rotation, setRotation] = useState<string | null>(null)

  const plane = draft?.plane

  const commitOffset = (axis: 'x' | 'y', raw: string): void => {
    const parsed = parseNumber(raw)
    if (parsed === undefined || !plane) return
    onChangePlane({ offset: { ...plane.offset, [axis]: parsed } as LocalWarpPoint })
  }

  return (
    <div
      className="canvasforge-selection-options canvasforge-texture-options"
      data-canvasforge-region="texture-options"
      data-canvasforge-texture-status={state.status}
      data-canvasforge-texture-projection={draft?.projection ?? ''}
      data-canvasforge-texture-can-apply={canApply ? 'true' : 'false'}
      data-canvasforge-texture-editable={editing ? 'true' : 'false'}
      aria-disabled={!editing}
    >
      {/*
        两列结构（与 Selection 栏一致）：内容列可收缩+内部横向滚动，操作列不收缩。
        此前所有控件平铺，内容宽 1337px 而可用仅 773px，把「应用/重置/取消」
        推出了屏幕右侧 —— 用户看得到却点不到。
      */}
      <div className="canvasforge-selection-options-body" data-canvasforge-texture-body>
      <div className="canvasforge-selection-options-group" role="group" aria-label={t('editor.texture.projection.label')}>
        {(['plane', 'quad', 'mesh'] as const).map((projection) => (
          <button
            key={projection}
            type="button"
            className={draft?.projection === projection ? 'canvasforge-selection-operation is-active' : 'canvasforge-selection-operation'}
            data-canvasforge-texture-projection-option={projection}
            aria-pressed={draft?.projection === projection}
            disabled={!editing}
            onClick={() => onChangeProjection(projection)}
          >
            {t(`editor.texture.projection.${projection}`)}
          </button>
        ))}
      </div>

      {draft?.projection === 'plane' && plane && (
        <>
          <label className="canvasforge-selection-options-field">
            <span>{t('editor.texture.plane.offsetX')}</span>
            <input
              type="number"
              aria-label={t('editor.texture.plane.offsetX')}
              data-canvasforge-texture-offset-x
              disabled={!editing}
              value={offsetX ?? String(Math.round(plane.offset.x))}
              onChange={(event) => {
                setOffsetX(event.currentTarget.value)
                commitOffset('x', event.currentTarget.value)
              }}
              onBlur={() => setOffsetX(null)}
            />
          </label>
          <label className="canvasforge-selection-options-field">
            <span>{t('editor.texture.plane.offsetY')}</span>
            <input
              type="number"
              aria-label={t('editor.texture.plane.offsetY')}
              data-canvasforge-texture-offset-y
              disabled={!editing}
              value={offsetY ?? String(Math.round(plane.offset.y))}
              onChange={(event) => {
                setOffsetY(event.currentTarget.value)
                commitOffset('y', event.currentTarget.value)
              }}
              onBlur={() => setOffsetY(null)}
            />
          </label>
          <label className="canvasforge-selection-options-field">
            <span>{t('editor.texture.plane.rotation')}</span>
            <input
              type="number"
              aria-label={t('editor.texture.plane.rotation')}
              data-canvasforge-texture-rotation
              disabled={!editing}
              // `plane.rotation` 的单位就是**度**（与草稿一致），直接显示与写入，不做弧度换算。
              // 早先这里把度当弧度来回换算，导致输入 90 显示成 5157、存进去的值也错乱。
              value={rotation ?? String(Math.round(plane.rotation))}
              onChange={(event) => {
                setRotation(event.currentTarget.value)
                const degrees = parseNumber(event.currentTarget.value)
                if (degrees !== undefined) onChangePlane({ rotation: degrees })
              }}
              onBlur={() => setRotation(null)}
            />
          </label>
        </>
      )}

      <label className="canvasforge-selection-options-field">
        <span>{t('editor.texture.opacity')}</span>
        <input
          type="range"
          min={0}
          max={100}
          aria-label={t('editor.texture.opacity')}
          data-canvasforge-texture-opacity
          disabled={!editing}
          value={Math.round((draft?.opacity ?? 1) * 100)}
          onChange={(event) => onChangeOpacity(Number(event.currentTarget.value) / 100)}
        />
      </label>

      <label className="canvasforge-selection-options-field">
        <span>{t('editor.texture.blendMode.label')}</span>
        <select
          aria-label={t('editor.texture.blendMode.label')}
          data-canvasforge-texture-blend
          disabled={!editing}
          value={draft?.blendMode ?? 'normal'}
          onChange={(event) => onChangeBlendMode(event.currentTarget.value === 'multiply' ? 'multiply' : 'normal')}
        >
          <option value="normal">{t('editor.texture.blendMode.normal')}</option>
          <option value="multiply">{t('editor.texture.blendMode.multiply')}</option>
        </select>
      </label>

      {draft?.projection === 'plane' && (
        <span className="canvasforge-selection-options-hint" data-canvasforge-texture-next-hint>
          {t('editor.texture.hintFirst')}
        </span>
      )}

      {/*
        说明当前预览的含义：原图并未消失，只是纹理叠在上面。
        此前用户看到「原图 + 纹理」同时显示，容易误解为图层被合并或预览有误。
      */}
      {editing && (
        <span className="canvasforge-selection-options-hint" data-canvasforge-texture-preview-note title={t('editor.texture.previewNote')}>
          {t('editor.texture.previewNote')}
        </span>
      )}

      {onChangeMask && (
        <label className="canvasforge-selection-options-field">
          <span>{t('editor.texture.mask.label')}</span>
          <select
            aria-label={t('editor.texture.mask.label')}
            data-canvasforge-texture-mask
            disabled={!editing}
            title={t('editor.texture.mask.hint')}
            value={draft?.maskAssetId ?? ''}
            onChange={(event) => onChangeMask(event.currentTarget.value === '' ? undefined : event.currentTarget.value)}
          >
            <option value="">{t('editor.texture.mask.none')}</option>
            {maskOptions.map((option) => (
              <option key={option.assetId} value={option.assetId}>{option.label}</option>
            ))}
          </select>
        </label>
      )}

      </div>

      <div className="canvasforge-selection-options-actions">
        <button
          type="button"
          data-canvasforge-texture-reset
          disabled={!editing || busy}
          title={editing && !canApply ? t('editor.texture.noChangeHint') : undefined}
          onClick={onReset}
        >
          {t('editor.texture.reset')}
        </button>
        <button
          type="button"
          data-canvasforge-texture-apply
          disabled={!canApply || busy}
          title={!canApply ? t('editor.texture.noChangeHint') : undefined}
          onClick={onApply}
        >
          {busy ? t('editor.texture.applying') : t('editor.texture.apply')}
        </button>
        {/* 非编辑态没有可取消的草稿，Cancel 也应禁用（与其余控件一致）。 */}
        <button type="button" data-canvasforge-texture-cancel disabled={!editing || busy} onClick={onCancel}>
          {t('editor.texture.cancel')}
        </button>
      </div>
    </div>
  )
}