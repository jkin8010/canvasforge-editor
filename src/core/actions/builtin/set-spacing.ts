/**
 * set-spacing：把选中图层的相邻间距均匀化到指定值。
 *
 * 语义边界（写清楚，避免用户以为它是"微调"）：
 * - 它会**重新排列**选中图层——保持排序不变，但从第一个开始依次按固定间距摆放；
 * - 主轴自动判断（包围盒更宽按水平排，否则按垂直排）；
 * - 只有一个图层时不出现（间距没有意义）。
 *
 * 为什么用固定档位而不是"按比例缩放"：比例缩放的结果依赖当前间距，
 * 同样的操作在不同文档上得到不同数值，人和 AI 都难以预期。固定档位是可判定的。
 */

import type { EditorLayer } from '../../document/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'

const STEPS: ReadonlyArray<{ gap: number; label: string; description: string }> = [
  { gap: 8, label: '紧凑 8px', description: '相邻间距统一为 8px，会重新排列选中图层' },
  { gap: 16, label: '标准 16px', description: '相邻间距统一为 16px，会重新排列选中图层' },
  { gap: 32, label: '宽松 32px', description: '相邻间距统一为 32px，会重新排列选中图层' },
]

type Axis = 'x' | 'y'

function sizeAlong(layer: EditorLayer, axis: Axis): number {
  const scale = axis === 'x' ? Math.abs(layer.transform.scaleX) : Math.abs(layer.transform.scaleY)
  const base = axis === 'x' ? layer.size.width : layer.size.height
  return base * (Number.isFinite(scale) && scale > 0 ? scale : 1)
}

function positionAlong(layer: EditorLayer, axis: Axis): number {
  return axis === 'x' ? layer.transform.x : layer.transform.y
}

/** 主轴：包围盒更宽就横排，否则竖排。 */
function axisOf(layers: readonly EditorLayer[]): Axis {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const layer of layers) {
    minX = Math.min(minX, layer.transform.x)
    minY = Math.min(minY, layer.transform.y)
    maxX = Math.max(maxX, layer.transform.x + sizeAlong(layer, 'x'))
    maxY = Math.max(maxY, layer.transform.y + sizeAlong(layer, 'y'))
  }
  return maxX - minX >= maxY - minY ? 'x' : 'y'
}

export function registerSetSpacing(): void {
  registerDesignAction({
    kind: 'set-spacing',
    label: '均匀间距',
    matches(context: DesignActionContext): boolean {
      return context.selection.filter((id) => Boolean(context.document.layers[id])).length >= 2
    },
    candidates(context: DesignActionContext) {
      const layers = context.selection
        .map((id) => context.document.layers[id])
        .filter((layer): layer is EditorLayer => Boolean(layer))

      return STEPS.map(({ gap, label, description }) => ({
        kind: 'set-spacing',
        label,
        description,
        expand(): readonly DocumentPatch[] {
          const axis = axisOf(layers)
          const sorted = [...layers].sort((left, right) => positionAlong(left, axis) - positionAlong(right, axis))
          const first = sorted[0]
          if (!first) return []

          const patches: DocumentPatch[] = []
          let cursor = positionAlong(first, axis) + sizeAlong(first, axis) + gap
          for (const layer of sorted.slice(1)) {
            const target = Math.round(cursor)
            if (target !== positionAlong(layer, axis)) {
              patches.push({ op: 'replace', path: ['layers', layer.id, 'transform', axis], value: target })
            }
            cursor = target + sizeAlong(layer, axis) + gap
          }
          return patches
        },
      }))
    },
  })
}
