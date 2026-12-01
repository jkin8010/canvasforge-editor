import {
  DEFAULT_LOWER_PANEL_ID,
  DEFAULT_UPPER_PANEL_ID,
  DOCK_SPLIT_DEFAULT,
  DOCK_SPLIT_MAX,
  DOCK_SPLIT_MIN,
  DOCK_WIDTH_DEFAULT,
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  type WorkspaceLayout,
} from './types.js'

export function createDefaultWorkspaceLayout(): WorkspaceLayout {
  return {
    version: 1,
    rightDockWidth: DOCK_WIDTH_DEFAULT,
    rightDockCollapsed: false,
    rightDockSplit: DOCK_SPLIT_DEFAULT,
    upperPanelId: DEFAULT_UPPER_PANEL_ID,
    lowerPanelId: DEFAULT_LOWER_PANEL_ID,
    /*
     * 右侧面板列默认显示"图层 + 属性"，属性在图层面板**下面**。
     *
     * 属性描述的是"当前选中的东西"，而选中动作发生在图层列表里；把它放在图层上方
     * 会让视线在两者之间来回跳。先选图层、再看属性，顺序与操作顺序一致。
     */
    panelIds: [DEFAULT_LOWER_PANEL_ID, DEFAULT_UPPER_PANEL_ID],
    collapsedPanelIds: [],
    hiddenPanelIds: [],
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

/**
 * 属性面板排到图层面板之后。
 *
 * 属性描述"当前选中的东西"，选中发生在图层列表里；把它放在图层上方，视线要在
 * 两者之间来回跳。旧布局存的是 [属性, 图层]，这里统一迁移一次。
 *
 * 只移动这两个面板的相对位置，其它面板的先后顺序（用户自己排的）保持不变。
 */
function forPropertiesBelowLayers(ids: readonly string[]): string[] {
  const propertiesIndex = ids.indexOf(DEFAULT_UPPER_PANEL_ID)
  const layersIndex = ids.indexOf(DEFAULT_LOWER_PANEL_ID)
  if (propertiesIndex === -1 || layersIndex === -1 || propertiesIndex > layersIndex) return [...ids]
  const rest = ids.filter((id) => id !== DEFAULT_UPPER_PANEL_ID)
  const anchorsLayers = rest.indexOf(DEFAULT_LOWER_PANEL_ID)
  rest.splice(anchorsLayers + 1, 0, DEFAULT_UPPER_PANEL_ID)
  return rest
}

/** 兜底：去掉重复项，保持首次出现的位置。 */
function orderPanels(ids: readonly string[]): string[] {
  const seen = new Set<string>()
  return ids.filter((id) => (seen.has(id) ? false : (seen.add(id), true)))
}

export function normalizeWorkspaceLayout(input: unknown): WorkspaceLayout {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input) ||
    (input as { version?: unknown }).version !== 1
  ) {
    return createDefaultWorkspaceLayout()
  }

  const record = input as Record<string, unknown>

  return {
    version: 1,
    rightDockWidth: isFiniteNumber(record.rightDockWidth)
      ? clamp(record.rightDockWidth, DOCK_WIDTH_MIN, DOCK_WIDTH_MAX)
      : DOCK_WIDTH_DEFAULT,
    rightDockCollapsed: isBoolean(record.rightDockCollapsed)
      ? record.rightDockCollapsed
      : false,
    rightDockSplit: isFiniteNumber(record.rightDockSplit)
      ? clamp(record.rightDockSplit, DOCK_SPLIT_MIN, DOCK_SPLIT_MAX)
      : DOCK_SPLIT_DEFAULT,
    upperPanelId: isNullableString(record.upperPanelId)
      ? record.upperPanelId
      : DEFAULT_UPPER_PANEL_ID,
    lowerPanelId: isNullableString(record.lowerPanelId)
      ? record.lowerPanelId
      : DEFAULT_LOWER_PANEL_ID,
    // 缺省视为"无隐藏面板"：旧布局数据不需要迁移。
    hiddenPanelIds: Array.isArray(record.hiddenPanelIds)
      ? record.hiddenPanelIds.filter((id): id is string => typeof id === 'string')
      : [],
    collapsedPanelIds: Array.isArray(record.collapsedPanelIds)
      ? record.collapsedPanelIds.filter((id): id is string => typeof id === 'string')
      : [],
    // 旧布局只有 upper/lower 两个位置：缺省时据此推导，保持兼容。
    panelIds: orderPanels(forPropertiesBelowLayers(
      Array.isArray(record.panelIds)
        ? record.panelIds.filter((id): id is string => typeof id === 'string')
        : [isNullableString(record.upperPanelId) ? record.upperPanelId : DEFAULT_UPPER_PANEL_ID,
           isNullableString(record.lowerPanelId) ? record.lowerPanelId : DEFAULT_LOWER_PANEL_ID]
            .filter((id): id is string => id !== null),
    )),
  }
}
