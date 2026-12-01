/**
 * align-to-reference：把选中图层对齐到**一个参考图层**。
 *
 * 与另外两个对齐动作的区别只在参照框来源：
 * - align-to-canvas：参照 = 画布
 * - align-to-selection-bounds：参照 = 选中项的包围盒
 * - align-to-reference：参照 = 指定图层的包围盒（真实排版里最常用的一种）
 *
 * 为什么参考必须显式给：headless 会话没有「用户最后点了谁」这个概念，
 * 而 UI 的选中顺序也不该成为隐式契约。给不出参考就列不出候选——
 * 这比猜一个「大概对」的参考更符合 gap 策略。
 */

import type { EditorLayer } from '../../document/index.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'
import { ALIGN_MODES, buildAlignPatches, footprint, type Bounds } from './align-to-canvas.js'

function referenceBounds(layer: EditorLayer): Bounds {
  const size = footprint(layer)
  return { x: layer.transform.x, y: layer.transform.y, width: size.width, height: size.height }
}

export function registerAlignToReference(): void {
  registerDesignAction({
    kind: 'align-to-reference',
    label: '对齐到参考图层',
    matches(context: DesignActionContext): boolean {
      const referenceId = context.referenceLayerId
      if (!referenceId) return false
      if (!context.document.layers[referenceId]) return false
      // 除参考本身外至少还要有一个目标，否则没有可移动的对象。
      return context.selection.some((id) => id !== referenceId && Boolean(context.document.layers[id]))
    },
    candidates(context: DesignActionContext) {
      const reference = context.referenceLayerId
        ? context.document.layers[context.referenceLayerId]
        : undefined
      if (!reference) return []
      const bounds = referenceBounds(reference)
      const targets = context.selection
        .filter((id) => id !== reference.id)
        .map((id) => context.document.layers[id])
        .filter((layer): layer is EditorLayer => Boolean(layer))

      return ALIGN_MODES.map(({ mode, label, description }) => ({
        kind: 'align-to-reference',
        label,
        description: description + '（参照：' + reference.name + '）',
        expand: () => buildAlignPatches(targets, bounds, mode),
      }))
    },
  })
}
