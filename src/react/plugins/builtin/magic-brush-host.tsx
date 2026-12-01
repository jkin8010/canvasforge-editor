import { createContext, useContext } from 'react'

/**
 * 涂抹状态所属的编辑器实例。
 *
 * 主编辑器与遮罩编辑器是两个独立的 EditorProvider，但涂抹的开关/参数曾经放在
 * 一个模块级单例里：主界面选中魔法笔刷，遮罩编辑器里显示"移动"却能涂抹。
 * 现在按宿主分片，每个实例各持一份。
 */
export const BrushHostContext = createContext<string>('main')

export function useBrushHost(): string {
  return useContext(BrushHostContext)
}
