/**
 * set-text-align：调整文本图层的**内容对齐**。
 *
 * 与 align-to-* 族刻意区分：那组动的是图层的**位置**（改 transform.x/y），
 * 这个动的是文本在自身框内的排布（改 align）。两者同名会让人以为功能重复，
 * 所以 kind 与标签都带上 text。
 */

import type { EditorLayer } from '../../document/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'

type TextAlign = 'left' | 'center' | 'right' | 'justify'

const MODES: ReadonlyArray<{ align: TextAlign; label: string; description: string }> = [
  { align: 'left', label: '文本左对齐', description: '文本在自身框内靠左（不改图层位置）' },
  { align: 'center', label: '文本居中', description: '文本在自身框内居中（不改图层位置）' },
  { align: 'right', label: '文本右对齐', description: '文本在自身框内靠右（不改图层位置）' },
  { align: 'justify', label: '两端对齐', description: '文本两端对齐（不改图层位置）' },
]

function isTextLayer(layer: EditorLayer): boolean {
  return layer.type === 'text'
}

export function registerSetTextAlign(): void {
  registerDesignAction({
    kind: 'set-text-align',
    label: '文本对齐',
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

      return MODES.map(({ align, label, description }) => ({
        kind: 'set-text-align',
        label,
        description,
        expand(): readonly DocumentPatch[] {
          const patches: DocumentPatch[] = []
          for (const layer of layers) {
            const current = (layer as { align?: TextAlign }).align
            // 只产生实际变化：已是对齐值时点一下不该涨 revision。
            if (current === align) continue
            patches.push({ op: 'replace', path: ['layers', layer.id, 'align'], value: align })
          }
          return patches
        },
      }))
    },
  })
}
