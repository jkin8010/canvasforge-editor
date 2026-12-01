export interface WorkspaceLayout {
  version: 1
  rightDockWidth: number
  rightDockCollapsed: boolean
  rightDockSplit: number
  upperPanelId: string | null
  lowerPanelId: string | null
  /**
   * 被用户从右侧停靠区**隐藏**的面板 id。
   *
   * 右侧的图标列按这个集合显示/隐藏对应面板：点击图标在
   * "显示到空位" 与 "移出停靠区" 之间切换。
   * 未列出的面板视为可见，因此旧布局数据不需要迁移。
   */
  hiddenPanelIds?: readonly string[]
  /**
   * 右侧面板列里**自上而下显示**的面板 id（可多个，超出高度时滚动）。
   *
   * 兼容：缺省时回退到 `[upperPanelId, lowerPanelId]`，因此旧布局无需迁移。
   * 相比原来的固定上下两区，这里允许用户同时展开任意数量面板。
   */
  panelIds?: readonly string[]
  /** 被折叠（只留标题行）的面板 id；折叠状态与"是否显示"无关。 */
  collapsedPanelIds?: readonly string[]
}

export interface LayoutStorage {
  load(key: string): WorkspaceLayout | null | Promise<WorkspaceLayout | null>
  save(key: string, layout: WorkspaceLayout): void | Promise<void>
}

export const WORKSPACE_LAYOUT_KEY = 'canvasforge.editor.workspace.layout.v1'

export const DOCK_WIDTH_MIN = 240
export const DOCK_WIDTH_MAX = 520
export const DOCK_WIDTH_DEFAULT = 300
export const DOCK_SPLIT_MIN = 0.2
export const DOCK_SPLIT_MAX = 0.8
export const DOCK_SPLIT_DEFAULT = 0.44
export const DEFAULT_UPPER_PANEL_ID = 'canvasforge.builtin.properties'
export const DEFAULT_LOWER_PANEL_ID = 'canvasforge.builtin.layers'
