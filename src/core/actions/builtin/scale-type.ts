/**
 * scale-type：调整文本字号。
 *
 * 第二个内置动作选它，是因为「再醒目一点」这类意图最常落在字号上，
 * 而且它的语义 → 参数映射没有歧义（乘一个比例尺），适合作为示范。
 *
 * 注意：只对文本图层生效；其他图层不在候选里出现，而不是出现后悄悄失效。
 */

import type { EditorLayer } from '../../document/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'

const STEPS: ReadonlyArray<{ ratio: number; label: string; description: string }> = [
  { ratio: 1.25, label: '放大 25%', description: '字号乘以 1.25，用于「再醒目一点」' },
  { ratio: 1.5, label: '放大 50%', description: '字号乘以 1.5，用于「明显放大」' },
  { ratio: 0.8, label: '缩小 20%', description: '字号乘以 0.8，用于「收一点」' },
]

/** 字号下限/上限：低于 1px 无法渲染，超过 1024px 基本是误操作。 */
const MIN_FONT_SIZE = 1
const MAX_FONT_SIZE = 1024

function isTextLayer(layer: EditorLayer): boolean {
  return layer.type === 'text'
}

export function registerScaleType(): void {
  registerDesignAction({
    kind: 'scale-type',
    label: '调整字号',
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

      return STEPS.map(({ ratio, label, description }) => ({
        kind: 'scale-type',
        label,
        description,
        expand(): readonly DocumentPatch[] {
          const patches: DocumentPatch[] = []
          for (const layer of layers) {
            const current = (layer as { fontSize?: number }).fontSize ?? 16
            const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(current * ratio)))
            if (next === current) continue
            patches.push({ op: 'replace', path: ['layers', layer.id, 'fontSize'], value: next })
          }
          return patches
        },
      }))
    },
  })
}
