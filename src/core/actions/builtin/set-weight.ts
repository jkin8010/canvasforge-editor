/**
 * set-weight：调整文本图层字重。
 *
 * 为什么它属于「让标题更醒目」这条意图：字号放大受版面宽度限制，字重不会。
 * 三档取自字体库里真实存在的字重（400 / 700），不做合成加粗——
 * 合成加粗（描边模拟）在中文字形上会把笔画糊在一起，比不加还糟。
 */

import type { EditorLayer } from '../../document/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import { fontWeightOf } from '../../document/types.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'

const WEIGHTS: ReadonlyArray<{ weight: number; label: string; description: string }> = [
  { weight: 400, label: '常规字重', description: '回到 400（常规），用于「收一点」' },
  { weight: 700, label: '加粗', description: '改为 700（粗体），用于「更醒目」' },
]

function isTextLayer(layer: EditorLayer): boolean {
  return layer.type === 'text'
}

export function registerSetWeight(): void {
  registerDesignAction({
    kind: 'set-weight',
    label: '调整字重',
    matches(context: DesignActionContext): boolean {
      return context.selection.some((id) => {
        const layer = context.document.layers[id]
        return layer ? isTextLayer(layer) : false
      })
    },
    candidates(context: DesignActionContext) {
      const layers = context.selection
        .map((id) => context.document.layers[id])
        .filter((layer): layer is EditorLayer => Boolean(layer) && isTextLayer(layer as EditorLayer))

      return WEIGHTS.map(({ weight, label, description }) => ({
        kind: 'set-weight',
        label,
        description,
        expand(): readonly DocumentPatch[] {
          const patches: DocumentPatch[] = []
          for (const layer of layers) {
            if (fontWeightOf(layer as never) === weight) continue
            patches.push({ op: 'replace', path: ['layers', layer.id, 'fontWeight'], value: weight })
          }
          return patches
        },
      }))
    },
  })
}
