/**
 * Application Menu 的结构（当前五个顶层菜单）。
 *
 * 菜单只描述"顺序与分组"，动作语义全部在 Action Registry 里：
 * 同一动作不会因为出现在菜单里就必须再实现一遍。
 */
export interface MenuActionItem {
  readonly kind: 'action'
  /** Action Registry 里的 ID。 */
  readonly id: string
}

export interface MenuSeparatorItem {
  readonly kind: 'separator'
  /** 稳定的 React key；分隔线不需要 action ID。 */
  readonly id: string
}

export type ApplicationMenuItem = MenuActionItem | MenuSeparatorItem

export interface ApplicationMenu {
  readonly id: string
  readonly labelKey: string
  readonly items: readonly ApplicationMenuItem[]
}

const action = (id: string): MenuActionItem => ({ kind: 'action', id })
const separator = (id: string): MenuSeparatorItem => ({ kind: 'separator', id })

/**
 * 与传统图像编辑器对齐的顶层菜单，只保留已有能力的条目。
 *
 * 刻意没有 File：新建/打开/保存属于 Host 的文档生命周期
 * （编辑器不持有文件系统、也不猜存盘语义），这里不造假入口。
 */
export const APPLICATION_MENUS: readonly ApplicationMenu[] = [
  {
    id: 'edit',
    labelKey: 'editor.menu.edit',
    items: [action('edit.undo'), action('edit.redo')],
  },
  {
    id: 'select',
    labelKey: 'editor.menu.select',
    items: [action('select.all'), action('select.invert'), separator('select.sep.1'), action('select.deselect')],
  },
  {
    id: 'image',
    labelKey: 'editor.menu.image',
    items: [action('image.crop.apply'), action('image.crop.cancel')],
  },
  {
    id: 'layer',
    labelKey: 'editor.menu.layer',
    items: [
      action('layer.warp.begin'),
      action('layer.warp.apply'),
      action('layer.warp.cancel'),
      separator('layer.sep.1'),
      action('layer.texture.begin'),
      action('layer.texture.apply'),
      action('layer.texture.cancel'),
    ],
  },
  {
    id: 'view',
    labelKey: 'editor.menu.view',
    items: [
      action('view.background.document'),
      action('view.background.transparent'),
      action('view.background.black'),
      action('view.background.white'),
    ],
  },
]

/** 菜单引用到的全部 action ID（按出现顺序，含重复）。 */
export function collectMenuActionIds(menus: readonly ApplicationMenu[] = APPLICATION_MENUS): readonly string[] {
  const ids: string[] = []
  for (const menu of menus) {
    for (const item of menu.items) {
      if (item.kind === 'action') ids.push(item.id)
    }
  }
  return ids
}
