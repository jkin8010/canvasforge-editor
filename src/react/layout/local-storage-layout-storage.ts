import type { LayoutStorage, WorkspaceLayout } from './types.js'

/**
 * 基于 localStorage 的布局存储。
 *
 * 布局记录的是**用户对界面的偏好**：面板顺序、折叠/展开、停靠宽度。这些必须跨会话
 * 保留——用户把面板收起来、把栏拉宽，下次打开还是那个样子，否则每次都要重做一遍。
 *
 * 读取失败（禁用存储、配额、损坏的 JSON）一律当作"没有存过"，交给 normalize 补默认值；
 * 界面偏好不值得让整个编辑器起不来。
 */
export class LocalStorageLayoutStorage implements LayoutStorage {
  constructor(private readonly storage: Storage) {}

  load(key: string): WorkspaceLayout | null {
    try {
      const raw = this.storage.getItem(key)
      if (!raw) return null
      const parsed: unknown = JSON.parse(raw)
      return typeof parsed === 'object' && parsed !== null ? (parsed as WorkspaceLayout) : null
    } catch {
      return null
    }
  }

  save(key: string, layout: WorkspaceLayout): void {
    try {
      this.storage.setItem(key, JSON.stringify(layout))
    } catch {
      // 隐私模式或配额用尽：偏好存不下不影响编辑，下次用默认布局即可。
    }
  }
}

/** 拿到可用的 localStorage；服务端渲染或浏览器禁用存储时返回 undefined。 */
export function resolveLocalStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch {
    return undefined
  }
}
