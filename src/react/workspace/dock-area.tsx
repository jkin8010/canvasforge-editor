import { useCallback, useRef } from 'react'

import type { PanelDefinition } from '../plugins/types.js'
import type { WorkspaceLayoutController } from '../layout/use-workspace-layout.js'
import { panelGlyph } from './panel-icons.js'
import { PanelErrorBoundary } from './panel-error-boundary.js'
import type { EditorDiagnostic } from '../types.js'
import { useI18n } from '../../i18n/index.js'

interface DockAreaProps {
  panels: readonly PanelDefinition[]
  layout: WorkspaceLayoutController
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void
}

const DOCK_WIDTH_STEP = 16
const DOCK_SPLIT_STEP = 0.04

function PanelHeader({
  region,
  panelId,
  panels,
  onChange,
}: {
  region: 'upper' | 'lower'
  panelId: string | null
  panels: readonly PanelDefinition[]
  onChange(region: 'upper' | 'lower', panelId: string): void
}): React.ReactNode {
  const { t } = useI18n()
  return (
    <div className="canvasforge-panel-header">
      <select
        className="canvasforge-panel-switcher"
        aria-label={region === 'upper' ? t('editor.dock.upperPanel') : t('editor.dock.lowerPanel')}
        value={panelId ?? ''}
        onChange={(event) => onChange(region, event.target.value)}
      >
        {panels.map((panel) => <option key={panel.id} value={panel.id}>{resolvePanelTitle(panel, t)}</option>)}
      </select>
    </div>
  )
}

/**
 * 右侧图标列：点击切换面板显隐。
 *
 * ## 为什么需要它
 *
 * 原设计只有上/下两区各一个下拉切换面板，用户看不到"还有哪些面板"，
 * 也不知道哪些正被隐藏。图标列把可选面板全部摊开，点一下就能显示或收起。
 *
 * 图标用面板标题首字母，避免为每个内置面板再引入一套图标资源。
 */
function DockPanelRail({
  panels,
  visibleIds,
  collapsed,
  onToggle,
}: {
  panels: readonly PanelDefinition[]
  /** 当前**真正显示在面板列里**的 id。 */
  visibleIds: readonly string[]
  /** 停靠区已收起：图标全部弱化，但点一下就能展开对应面板。 */
  collapsed: boolean
  onToggle(panelId: string): void
}): React.ReactNode {
  const { t } = useI18n()
  return (
    <div
      className="canvasforge-dock-rail"
      data-canvasforge-region="dock-rail"
      data-canvasforge-dock-collapsed={collapsed ? 'true' : 'false'}
      role="toolbar"
      aria-label={t('editor.dock.panels')}
    >
      {panels.map((panel) => {
        // 高亮 = 正在显示。不能按"未被隐藏"判断——面板区只有上/下两个位置，
        // 七个面板里绝大多数本来就没显示，全部高亮会让图标列失去信息量。
        // 收起时面板一个都看不见，此时若仍按 active 高亮会自相矛盾。
        const shown = !collapsed && visibleIds.includes(panel.id)
        const title = resolvePanelTitle(panel, t)
        const hint = collapsed
          ? `${title}（点击展开）`
          : shown
            ? `${title}（点击收起）`
            : `${title}（点击显示）`
        return (
          <button
            key={panel.id}
            type="button"
            className="canvasforge-dock-rail-item"
            data-canvasforge-dock-rail-item={panel.id}
            data-canvasforge-dock-rail-active={shown ? 'true' : 'false'}
            aria-pressed={shown}
            title={hint}
            onClick={() => onToggle(panel.id)}
          >
            {panelGlyph(panel.id)}
          </button>
        )
      })}
    </div>
  )
}

export function DockArea({
  panels,
  layout,
  onDiagnostic,
}: DockAreaProps): React.ReactNode {
  const { t } = useI18n()
  const { layout: currentLayout, setDockWidth, setDockCollapsed, togglePanelVisible, togglePanelCollapsed, commit } = layout

  const draggingRef = useRef(false)

  const dockStyle = (
    collapsed: boolean,
    width: number,
  ): React.CSSProperties =>
    collapsed
      ? { ['--canvasforge-dock-width' as string]: '32px' }
      : { ['--canvasforge-dock-width' as string]: `${width}px` }

  const handleWidthKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setDockWidth(currentLayout.rightDockWidth - DOCK_WIDTH_STEP)
        void commit()
      } else if (e.key === 'ArrowRight') {
        setDockWidth(currentLayout.rightDockWidth + DOCK_WIDTH_STEP)
        void commit()
      }
    },
    [currentLayout.rightDockWidth, setDockWidth, commit],
  )

  /** 拖动分隔条调整停靠区宽度。 */
  const handleWidthPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const startWidth = currentLayout.rightDockWidth
    const onMove = (move: PointerEvent): void => {
      // 向左拖动 = 变宽，因此取负。
      setDockWidth(startWidth - (move.clientX - startX))
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      void commit()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [currentLayout.rightDockWidth, setDockWidth, commit])

  const collapsedPanelIds = currentLayout.collapsedPanelIds ?? []
  const shownIds = currentLayout.panelIds
    ?? [currentLayout.upperPanelId, currentLayout.lowerPanelId].filter((id): id is string => id !== null)
  // 按 `shownIds` 的顺序渲染（即用户添加的顺序），而不是按注册顺序：
  // 保持与图标列一致的阅读顺序，新显示的面板追加在末尾。
  const byId = new Map(panels.map((panel) => [panel.id, panel]))
  const shownPanels = shownIds
    .map((id) => byId.get(id))
    .filter((panel): panel is PanelDefinition => panel !== undefined)

  const collapsed = currentLayout.rightDockCollapsed

  return (
    <div
      className="canvasforge-right-dock"
      data-canvasforge-region="right-dock"
      data-canvasforge-dock-collapsed={collapsed ? 'true' : 'false'}
      style={dockStyle(collapsed, currentLayout.rightDockWidth)}
    >
      {/*
       * 收起时保留图标列：整条停靠区消失会让用户失去"这里有什么"的记忆，
       * 每次都要先点展开再找面板。留下弱化的图标，收起状态本身就成了目录。
       */}
      <DockPanelRail
        panels={panels}
        visibleIds={shownIds}
        collapsed={collapsed}
        onToggle={(panelId) => {
          if (!collapsed) {
            togglePanelVisible(panelId)
            void commit()
            return
          }
          // 收起时点图标的意图是「我要看这个面板」，不是「切换它的开闭」。
          // 若该面板本来就在列表里，直接展开即可；toggle 会把它关掉。
          setDockCollapsed(false)
          if (!shownIds.includes(panelId)) togglePanelVisible(panelId)
          void commit()
        }}
      />
      {!collapsed && (
        <div className="canvasforge-dock-panels" data-canvasforge-region="dock-panels">
          {shownPanels.length === 0 && (
            <div className="canvasforge-dock-empty" data-canvasforge-dock-empty>
              {t('editor.dock.noPanel')}
            </div>
          )}
          {shownPanels.map((panel) => {
            const panelCollapsed = collapsedPanelIds.includes(panel.id)
            return (
              // 每个面板一块，按显示顺序自上而下；总高超出可视区时整列滚动，
              // 而不是把面板压扁——压扁会让内容全部不可用。
              <section
                key={panel.id}
                className="canvasforge-panel-wrapper"
                data-canvasforge-dock-panel={panel.id}
                data-collapsed={panelCollapsed ? 'true' : undefined}
              >
                {/*
                  折叠：标题行本身就是开关。
                  面板多起来以后，收起不用的那几个，剩下的才有足够高度。
                */}
                <div
                  className="canvasforge-panel-header"
                  onClick={() => {
                    togglePanelCollapsed(panel.id)
                    void commit()
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    togglePanelCollapsed(panel.id)
                    void commit()
                  }}
                  role="button"
                  tabIndex={0}
                  aria-expanded={!panelCollapsed}
                >
                  {/*
                    箭头指示折叠状态：.canvasforge-panel-chevron 用 transform 旋转，
                    比换图标更容易看出"同一个控件改变了状态"。
                  */}
                  <svg
                    className="canvasforge-panel-chevron"
                    data-open={panelCollapsed ? undefined : 'true'}
                    width="8"
                    height="8"
                    viewBox="0 0 8 8"
                    aria-hidden="true"
                  >
                    <path d="M2 1 6 4 2 7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="canvasforge-panel-title">{resolvePanelTitle(panel, t)}</span>
                  <button
                    type="button"
                    className="canvasforge-panel-close"
                    aria-label={t('editor.dock.hidePanel')}
                    title={t('editor.dock.hidePanel')}
                    onClick={(event) => {
                      event.stopPropagation()
                      togglePanelVisible(panel.id)
                      void commit()
                    }}
                  >
                    ×
                  </button>
                </div>
                {!panelCollapsed && (
                  <PanelErrorBoundary panelId={panel.id} onDiagnostic={onDiagnostic}>
                    <panel.component panelId={panel.id} />
                  </PanelErrorBoundary>
                )}
              </section>
            )
          })}
        </div>
      )}
      <div
        className="canvasforge-dock-separator canvasforge-dock-width-separator"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('editor.dock.resizeRight')}
        tabIndex={0}
        onKeyDown={handleWidthKeyDown}
        onPointerDown={handleWidthPointerDown}
      />
      <button
        type="button"
        className="canvasforge-dock-collapse"
        aria-label={collapsed ? t('editor.dock.expand') : t('editor.dock.collapse')}
        onClick={() => {
          setDockCollapsed(!collapsed)
          void commit()
        }}
      >
        {collapsed ? '\u25C0' : '\u25B6'}
      </button>
    </div>
  )
}

/**
 * 面板标题：优先用插件登记的 i18n key（`titleKey`），否则退回插件提供的显示字符串。
 * 宿主/第三方插件可以继续只给 `title`，行为不变。
 */
function resolvePanelTitle(panel: PanelDefinition, t: (key: string) => string): string {
  return panel.titleKey ? t(panel.titleKey) : panel.title
}
