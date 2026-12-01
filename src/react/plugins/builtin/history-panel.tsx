import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'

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
  const jumpingRef = useRef(false)
  const pendingJumpRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const [jumpFailed, setJumpFailed] = useState(false)

  // 面板可能在倒带途中被关闭或卸载：之后不能再排下一次跳转，也不能往已卸载的组件写 state。
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const runJump = (target: number): void => {
    jumpingRef.current = true
    setJumpFailed(false)
    void editor
      .jumpToHistory(target)
      .catch(() => {
        if (mountedRef.current) setJumpFailed(true)
      })
      .finally(() => {
        jumpingRef.current = false
        /*
         * 逐条倒带中间有 await，按钮在这段时间里仍然可点。合并成「只跳最后一次点击的下标」，
         * 而不是把第二次请求并发塞进同一个序列——那会让两次 take/apply 交错，
         * History 与文档永久失步。丢掉最后一次点击同样不行：用户看到的仍是旧位置。
         */
        const next = pendingJumpRef.current
        pendingJumpRef.current = null
        if (next !== null && mountedRef.current) runJump(next)
      })
  }

  const select = (index: number): void => {
    /*
     * 只在没在跳的时候才用「点的是当前行」短路：倒带期间 currentIndex 还是出发前的值，
     * 从 5 跳到 2 的途中再点 5（想退回原位）会命中这条短路，最后一次点击被静默丢掉。
     */
    if (!jumpingRef.current && index === currentIndex) return
    if (jumpingRef.current) {
      pendingJumpRef.current = index
      return
    }
    runJump(index)
  }

  return (
    <div className="canvasforge-panel canvasforge-history-panel" data-canvasforge-region="history-panel">
      {entries.length === 0 ? (
        <p className="canvasforge-placeholder-text">{t('panel.canvasforge.builtin.history.empty')}</p>
      ) : null}
      {jumpFailed ? (
        <p className="canvasforge-history-error" role="alert">
          {t('panel.canvasforge.builtin.history.jumpFailed')}
        </p>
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
          /*
           * 已撤销与合并次数同时写进 aria-label：行内的灰色和角标对读屏不可见，
           * 只靠 title 的话键盘/读屏用户拿不到这两个状态。
           */
          const parts = [t('panel.canvasforge.builtin.history.jumpTo', { label: entry.label })]
          if (entry.mergeCount > 1) {
            parts.push(t('panel.canvasforge.builtin.history.merged', { count: entry.mergeCount }))
          }
          if (undone) parts.push(t('panel.canvasforge.builtin.history.undone'))
          const ariaLabel = parts.join(' · ')
          return (
            <li key={entry.id + '-' + index} className="canvasforge-history-item">
              <button
                type="button"
                className={'canvasforge-history-entry' + (undone ? ' is-undone' : '')}
                data-canvasforge-history-index={index}
                data-active={active ? 'true' : 'false'}
                data-undone={undone ? 'true' : 'false'}
                aria-current={active ? 'true' : undefined}
                aria-label={ariaLabel}
                title={ariaLabel}
                onClick={() => select(index)}
              >
                <span className="canvasforge-history-label">{entry.label}</span>
                {entry.mergeCount > 1 ? (
                  <span className="canvasforge-history-merge" aria-hidden="true">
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
