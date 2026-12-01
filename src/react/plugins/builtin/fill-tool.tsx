import type { ComponentType } from 'react'
import type { ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useI18n } from '../../../i18n/index.js'

/**
 * 填充工具。
 *
 * ## 为什么单独做成工具
 *
 * 填充控件原先常驻在参数栏最左侧：不管当前在移动、选区还是裁切，那一排
 * 颜色框和"前景填充/背景填充"按钮都在。它占了参数栏近一半宽度，把真正与
 * 当前工具相关的参数挤出了可视区。
 *
 * 做成工具后，参数栏只在选中填充时才显示这些控件——这也是 Photoshop 的做法：
 * 参数栏永远只回答"当前这个工具能调什么"。
 */
export const FILL_TOOL_ID = 'canvasforge.builtin.fill'

/**
 * 油漆桶图标。
 *
 * 路径取自 Lucide 的 `paint-bucket`（ISC 许可）。编辑器包刻意不引入图标依赖——
 * 一个 React 组件库不该把整套图标字典带进使用方的产物——所以这里内联它的路径
 * 数据，并沿用本包其余图标的描边风格（currentColor / 1.6px / 无填充）。
 */
function FillIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-active={active}
      data-disabled={disabled}
    >
      <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" />
      <path d="m5 2 5 5" />
      <path d="M2 13h15" />
      <path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" />
    </svg>
  )
}

/**
 * 工具自身的参数占位。
 *
 * 真正的填充控件仍由参数栏渲染（它们依赖参数栏里已有的渐变、选区、拖拽逻辑）。
 * 这里给一句提示，避免选中工具后参数栏出现一片空白。
 */
function FillOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  const hint = t('tool.canvasforge.builtin.fill.options')
  return (
    <span className="canvasforge-move-options" data-tool-id={toolId}>
      {hint ? hint : null}
    </span>
  )
}

export const fillToolPresentation: ToolPresentationDefinition = {
  toolId: FILL_TOOL_ID,
  label: 'Paint bucket',
  labelKey: 'tool.canvasforge.builtin.fill.label',
  icon: FillIcon as ComponentType<ToolIconProps>,
  // 紧挨移动工具：两者都是"对现有内容动手"的基础工具。
  order: 2,
  optionsComponent: FillOptions as ComponentType<ToolOptionsProps>,
}

export const FILL_TOOL_PLUGIN_ID = 'canvasforge.builtin.fill-tool'

export function createFillToolPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: FILL_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      const unregister = context.registerToolPresentation(fillToolPresentation)
      return unregister
    },
  }
}
