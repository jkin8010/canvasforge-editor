import { useSyncExternalStore, type ComponentType } from 'react'
import type { ToolIconProps, ToolOptionsProps, ToolPresentationDefinition } from '../types.js'
import { useI18n } from '../../../i18n/index.js'
import { getPenState, setPenMode, setPenNodeMode, subscribePenState, setWorkPath, type PenMode, type PenNodeMode } from '../../path/pen-state.js'
import { createWorkPathMask } from '../../path/work-path-raster.js'
import { useEditor } from '../../editor/editor-context.js'

/**
 * 钢笔工具：逐个落点画出一条路径，回到起点闭合。
 *
 * ## 为什么自己做
 *
 * Leafer 提供了路径图元与内部编辑器框架，但**没有发布钢笔工具**：
 * `@leafer-in/editor` 里 `editInner` 的默认值写着 `"PathEditor"`，
 * 而该类从未注册（只有 `TextEditor` 注册了）。所以"点几下落一条路径"
 * 这件事没有任何现成实现可复用。
 *
 * 这里只做"折线钢笔"：单击落点，回到起点（或双击/Enter）闭合。
 * 贝塞尔手柄留到内部编辑器那一步再谈——先把"能画出一条可编辑路径"做出来。
 */
export const PEN_TOOL_ID = 'canvasforge.builtin.pen'

/** 钢笔图标：Lucide 的 `pen-tool`（ISC），沿用本包描边风格。 */
function PenIcon({ active, disabled }: ToolIconProps): React.ReactNode {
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
      <path d="m12 19 7-7 3 3-7 7-3-3z" />
      <path d="m18 13-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
      <path d="m2 2 7.586 7.586" />
      <circle cx="11" cy="11" r="2" />
    </svg>
  )
}

/**
 * 钢笔参数栏：Path / Shape 二选一，外加一行操作提示。
 *
 * 与 Photoshop 一致：Path 只留一条工作路径，Shape 才落成图层。
 * 只想要一条辅助线时，不该被迫在图层列表里多出一项。
 */
function PenOptions({ toolId }: ToolOptionsProps): React.ReactNode {
  const { t } = useI18n()
  const state = useSyncExternalStore(subscribePenState, getPenState, getPenState)
  const editor = useEditor()

  /**
   * 工作路径 → 选区。
   *
   * 把路径栅格化后作为选区资产写进文档，再设为当前像素选区——这样它就能被
   * 填充、做蒙版、参与后续所有选区操作。没有这一步，Path 模式画出来只是一条
   * 看得到、用不上的线。
   */
  const convertToSelection = async (): Promise<void> => {
    const workPath = getPenState().workPath
    if (!workPath) return
    const { width, height } = editor.document.canvas
    const dataUrl = createWorkPathMask(width, height, workPath)
    if (!dataUrl) return
    const assetId = 'work-path:selection'
    await editor.applyPatches([
      {
        op: 'add',
        path: ['assets', assetId],
        value: {
          id: assetId,
          kind: 'image',
          mimeType: 'image/png',
          source: { kind: 'data', data: dataUrl },
          width: Math.round(width),
          height: Math.round(height),
        },
      },
    ], t('tool.canvasforge.builtin.pen.toSelection'))
    editor.setPixelSelection({
      definition: { kind: 'raster', assetId, width: Math.round(width), height: Math.round(height) },
    })
    // 选区一旦建立，工作路径就完成了使命，清掉避免误以为它还生效。
    setWorkPath(null)
  }
  return (
    <span className="canvasforge-pen-options" data-tool-id={toolId}>
      <span className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.pen.mode')}>
        {(['path', 'shape'] as const).map((mode: PenMode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={state.mode === mode}
            data-active={state.mode === mode}
            data-canvasforge-pen-mode={mode}
            onClick={() => setPenMode(mode)}
          >
            {t(mode === 'path' ? 'tool.canvasforge.builtin.pen.modePath' : 'tool.canvasforge.builtin.pen.modeShape')}
          </button>
        ))}
      </span>
      <span className="canvasforge-segment" role="radiogroup" aria-label={t('tool.canvasforge.builtin.pen.nodeMode')}>
        {(['draw', 'add', 'delete', 'edit'] as const).map((mode: PenNodeMode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={state.nodeMode === mode}
            data-active={state.nodeMode === mode}
            data-canvasforge-pen-node-mode={mode}
            onClick={() => setPenNodeMode(mode)}
          >
            {t(`tool.canvasforge.builtin.pen.node.${mode}`)}
          </button>
        ))}
      </span>
      {state.workPath && (
        <button
          type="button"
          data-canvasforge-pen-action="to-selection"
          onClick={() => { void convertToSelection() }}
        >
          {t('tool.canvasforge.builtin.pen.toSelection')}
        </button>
      )}
      <span className="canvasforge-context-options-text">{t('tool.canvasforge.builtin.pen.options')}</span>
    </span>
  )
}

export const penToolPresentation: ToolPresentationDefinition = {
  toolId: PEN_TOOL_ID,
  label: 'Pen',
  labelKey: 'tool.canvasforge.builtin.pen.label',
  icon: PenIcon as ComponentType<ToolIconProps>,
  order: 3,
  optionsComponent: PenOptions as ComponentType<ToolOptionsProps>,
}

export const PEN_TOOL_PLUGIN_ID = 'canvasforge.builtin.pen-tool'

export function createPenToolPlugin(): import('../types.js').ReactEditorPlugin {
  return {
    id: PEN_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      const unregister = context.registerToolPresentation(penToolPresentation)
      return unregister
    },
  }
}
