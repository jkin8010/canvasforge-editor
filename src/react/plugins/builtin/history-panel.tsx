import type { ComponentType, ReactNode } from 'react'

import { useI18n } from '../../../i18n/index.js'
import { useEditor } from '../../editor/editor-context.js'
import type { PanelDefinition, PanelProps, ReactEditorPlugin } from '../types.js'

export const HISTORY_PANEL_ID = 'canvasforge.builtin.history'

/** 初始状态在 History State 里的下标。 */
const INITIAL_INDEX = -1

/**
 * History Panel：完整时间线 + 跳转。
 *
 * 读到的是 `HistoryState.entries`（含已撤销项，`currentIndex` 之后的画成灰色），
 * 点击任意一行会走 `jumpToHistory(index)` 逐条倒带/重放。面板不自己算补丁，
 * 也不缓存 entry——History 是唯一事实来源，重算只会让面板和文档不同步。
 */
function HistoryPanelInternal(_props: PanelProps): ReactNode {
  const editor = useEditor()
  const { t } = useI18n()
  const { entries, currentIndex } = editor.history

  const select = (index: number): void => {
    if (index === currentIndex) return
    void editor.jumpToHistory(index)
  }

  const label = (key: string, value: string, placeholder: string): string =>
    t(key).replace(placeholder, value)

  return (
    <div className="canvasforge-panel canvasforge-history-panel" data-canvasforge-region="history-panel">
      {entries.length === 0 ? (
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.history.empty')}</p>
      ) : null}
      <ul className="canvasforge-history-list" aria-label={t('panel.canvasforge.builtin.history.title')}>
        <li className="canvasforge-history-item">
          <button
            type="button"
            className="canvasforge-history-entry"
            data-canvasforge-history-index={INITIAL_INDEX}
            data-active={currentIndex === INITIAL_INDEX ? 'true' : 'false'}
            aria-current={currentIndex === INITIAL_INDEX ? 'true' : undefined}
            onClick={() => select(INITIAL_INDEX)}
          >
            <span className="canvasforge-history-label">{t('panel.canvasforge.builtin.history.initial')}</span>
          </button>
        </li>
        {entries.map((entry, index) => {
          const active = index === currentIndex
          const undone = index > currentIndex
          return (
            <li key={`${entry.id}-${index}`} className="canvasforge-history-item">
              <button
                type="button"
                className={`canvasforge-history-entry${undone ? ' is-undone' : ''}`}
                data-canvasforge-history-index={index}
                data-active={active ? 'true' : 'false'}
                data-undone={undone ? 'true' : 'false'}
                aria-current={active ? 'true' : undefined}
                aria-label={label('panel.canvasforge.builtin.history.jumpTo', entry.label, '{label}')}
                onClick={() => select(index)}
              >
                <span className="canvasforge-history-label">{entry.label}</span>
                {entry.mergeCount > 1 ? (
                  <span
                    className="canvasforge-history-merge"
                    title={label('panel.canvasforge.builtin.history.merged', String(entry.mergeCount), '{count}')}
                  >
                    {entry.mergeCount}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export const historyPanelDefinition: PanelDefinition = {
  id: HISTORY_PANEL_ID,
  title: 'History',
  titleKey: 'panel.canvasforge.builtin.history.title',
  component: HistoryPanelInternal as ComponentType<PanelProps>,
  defaultDock: 'right-bottom',
  order: 4,
}

export const HISTORY_PANEL_PLUGIN_ID = 'canvasforge.builtin.history-panel'

export function createHistoryPanelPlugin(): ReactEditorPlugin {
  return {
    id: HISTORY_PANEL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerPanel(historyPanelDefinition)
    },
  }
}
