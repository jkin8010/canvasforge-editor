import { useCallback, useEffect, useRef, useState } from 'react'

import type { EditorDiagnostic } from '../types.js'
import {
  createDefaultWorkspaceLayout,
  normalizeWorkspaceLayout,
} from './workspace-layout.js'
import type { LayoutStorage, WorkspaceLayout } from './types.js'
import { useI18nOptional } from '../../i18n/index.js'
import type { I18n } from '../../i18n/index.js'
import {
  DOCK_SPLIT_MAX,
  DOCK_SPLIT_MIN,
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  WORKSPACE_LAYOUT_KEY,
} from './types.js'

export interface WorkspaceLayoutController {
  /** 折叠/展开右侧面板列里的单个面板（只影响内容渲染）。 */
  togglePanelCollapsed(panelId: string): void
  layout: WorkspaceLayout
  loaded: boolean
  setDockWidth(width: number): void
  setDockSplit(split: number): void
  setDockCollapsed(collapsed: boolean): void
  setPanel(region: 'upper' | 'lower', panelId: string | null): void
  /** 显示/隐藏右侧面板（图标列点击）；隐藏即移出停靠区。 */
  togglePanelVisible(panelId: string): void
  commit(): Promise<void>
  reset(): Promise<void>
}

function applyLayout(
  layoutRef: React.RefObject<WorkspaceLayout>,
  setLayout: React.Dispatch<React.SetStateAction<WorkspaceLayout>>,
  next: WorkspaceLayout,
): void {
  layoutRef.current = next
  setLayout(next)
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

export function useWorkspaceLayout(
  storage: LayoutStorage,
  onDiagnostic?: (diagnostic: EditorDiagnostic) => void,
): WorkspaceLayoutController {
  const i18n = useI18nOptional()
  const [layout, setLayout] = useState<WorkspaceLayout>(() =>
    createDefaultWorkspaceLayout(),
  )
  // 回调与 i18n 用 ref 持有：它们每次渲染都可能是新函数，放进加载 effect 的依赖里
  // 会让「读已保存布局」在每次渲染后重跑，把用户刚改的布局覆盖回存储值。
  const onDiagnosticRef = useRef(onDiagnostic)
  const i18nRef = useRef(i18n)
  // 不在 render 期写 ref：并发渲染下被丢弃的那次渲染会把 ref 指向过期回调。
  // 这个 effect 排在加载 effect 之前，mount 时先同步一次。
  useEffect(() => {
    onDiagnosticRef.current = onDiagnostic
    i18nRef.current = i18n
  })
  const [loaded, setLoaded] = useState(false)
  const mountedRef = useRef(true)
  const layoutRef = useRef(layout)

  useEffect(() => {
    mountedRef.current = true
    let stale = false

    Promise.resolve()
      .then(() => storage.load(WORKSPACE_LAYOUT_KEY))
      .then((stored) => {
        if (stale || !mountedRef.current) return
        if (stored) {
          applyLayout(layoutRef, setLayout, normalizeWorkspaceLayout(stored))
        }
        setLoaded(true)
      })
      .catch((cause) => {
        if (stale || !mountedRef.current) return
        setLoaded(true)
        onDiagnosticRef.current?.({
          category: 'layout',
          code: 'layout-load-failed',
          message: layoutMessage(i18nRef.current, 'editor.layout.loadFailed', 'Failed to load workspace layout'),
          cause,
        })
      })

    return () => {
      stale = true
      mountedRef.current = false
    }
    // 只按 storage 身份重跑：加载一次，之后由用户操作驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage])

  const setDockWidth = useCallback((width: number) => {
    const clamped = clamp(width, DOCK_WIDTH_MIN, DOCK_WIDTH_MAX)
    applyLayout(layoutRef, setLayout, { ...layoutRef.current, rightDockWidth: clamped })
  }, [])

  const setDockSplit = useCallback((split: number) => {
    const clamped = clamp(split, DOCK_SPLIT_MIN, DOCK_SPLIT_MAX)
    applyLayout(layoutRef, setLayout, { ...layoutRef.current, rightDockSplit: clamped })
  }, [])

  const setDockCollapsed = useCallback((collapsed: boolean) => {
    applyLayout(layoutRef, setLayout, { ...layoutRef.current, rightDockCollapsed: collapsed })
  }, [])

  const setPanel = useCallback(
    (region: 'upper' | 'lower', panelId: string | null) => {
      applyLayout(
        layoutRef,
        setLayout,
        region === 'upper'
          ? { ...layoutRef.current, upperPanelId: panelId }
          : { ...layoutRef.current, lowerPanelId: panelId },
      )
    },
    [],
  )

  /**
   * 显示/隐藏右侧面板（图标列点击）。
   *
   * 隐藏：若该面板正占用上/下区，把该区置空并记入 `hiddenPanelIds`。
   * 显示：清掉标记，并放进**空着的区域**（上区优先）；两区都满时替换下区。
   *
   * 语义上是"移出/放回停靠区"，不是"销毁面板"——面板组件本身无状态，
   * 重新挂载不会丢文档数据（状态在 EditorProvider）。
   */
  const togglePanelVisible = useCallback(
    (panelId: string) => {
      const current = layoutRef.current
      // 必须按**有效**列表判断：旧布局没有 `panelIds`，若直接用 `?? []`
      // 会把已在显示的 upper/lower 当成"未显示"，一点击就把它们挤掉。
      const list = current.panelIds
        ?? [current.upperPanelId, current.lowerPanelId].filter((id): id is string => id !== null)
      const shown = list.includes(panelId)
      // 顺序固定为面板注册顺序（由调用方按需重排），这里只做增删。
      applyLayout(layoutRef, setLayout, {
        ...current,
        panelIds: shown ? list.filter((id) => id !== panelId) : [...list, panelId],
      })
    },
    [],
  )

  /**
   * 折叠/展开单个面板。
   *
   * 折叠只影响是否渲染内容，不改变"是否显示"——收起的面板仍在列表里、图标仍是
   * 高亮态，展开就用同一条路径恢复。
   */
  const togglePanelCollapsed = useCallback((panelId: string) => {
    const current = layoutRef.current
    const collapsed = current.collapsedPanelIds ?? []
    applyLayout(layoutRef, setLayout, {
      ...current,
      collapsedPanelIds: collapsed.includes(panelId)
        ? collapsed.filter((id) => id !== panelId)
        : [...collapsed, panelId],
    })
  }, [])

  const commit = useCallback(async () => {
    const snapshot = normalizeWorkspaceLayout(layoutRef.current)
    applyLayout(layoutRef, setLayout, snapshot)
    try {
      await storage.save(WORKSPACE_LAYOUT_KEY, snapshot)
    } catch (cause) {
      onDiagnosticRef.current?.({
        category: 'layout',
        code: 'layout-save-failed',
        message: layoutMessage(i18nRef.current, 'editor.layout.saveFailed', 'Failed to save workspace layout'),
        cause,
      })
    }
  }, [storage])

  const reset = useCallback(async () => {
    const defaults = createDefaultWorkspaceLayout()
    applyLayout(layoutRef, setLayout, defaults)
    try {
      await storage.save(WORKSPACE_LAYOUT_KEY, defaults)
    } catch (cause) {
      onDiagnosticRef.current?.({
        category: 'layout',
        code: 'layout-save-failed',
        message: layoutMessage(i18nRef.current, 'editor.layout.saveFailed', 'Failed to save workspace layout'),
        cause,
      })
    }
  }, [storage])

  return {
    layout,
    loaded,
    setDockWidth,
    setDockSplit,
    setDockCollapsed,
    setPanel,
    togglePanelVisible,
    togglePanelCollapsed,
    commit,
    reset,
  }
}

/** 布局诊断消息：Provider 之外退回英文常量，行为不变。 */
function layoutMessage(i18n: I18n | undefined, key: string, fallback: string): string {
  if (!i18n) return fallback
  try { return i18n.t(key) } catch { return fallback }
}
