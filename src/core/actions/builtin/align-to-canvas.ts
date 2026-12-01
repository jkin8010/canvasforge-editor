/**
 * 对齐动作族：把选中图层对齐到一个参照框。
 *
 * 两个成员共用同一套几何，只换参照框：
 * - align-to-canvas：参照框 = 画布；
 * - align-to-selection-bounds：参照框 = 选中图层的整体包围盒（Figma 多选对齐的行为）。
 *
 * 分成两个动作而不是给一个动作加参数，是因为「参照物是什么」是**意图层面**的差别，
 * 不是参数层面的微调：用户想的是「对齐到画布」还是「这几个互相对齐」。
 */

import type { EditorDocument, EditorLayer } from '../../document/index.js'
import type { DocumentPatch } from '../../../engine/types.js'
import { registerDesignAction, type DesignActionContext } from '../types.js'

export type AlignMode = 'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom'

export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 图层在画布上的实际占位。 */
export function footprint(layer: EditorLayer): { width: number; height: number } {
  const scaleX = Number.isFinite(layer.transform.scaleX) ? Math.abs(layer.transform.scaleX) : 1
  const scaleY = Number.isFinite(layer.transform.scaleY) ? Math.abs(layer.transform.scaleY) : 1
  return { width: layer.size.width * scaleX, height: layer.size.height * scaleY }
}

/** 选中图层的整体包围盒；空集合返回 undefined。 */
export function selectionBounds(layers: readonly EditorLayer[]): Bounds | undefined {
  if (layers.length === 0) return undefined
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const layer of layers) {
    const size = footprint(layer)
    minX = Math.min(minX, layer.transform.x)
    minY = Math.min(minY, layer.transform.y)
    maxX = Math.max(maxX, layer.transform.x + size.width)
    maxY = Math.max(maxY, layer.transform.y + size.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** 按 mode 计算某个图层在参照框内的目标位置。 */
export function alignTarget(layer: EditorLayer, bounds: Bounds, mode: AlignMode): { x?: number; y?: number } {
  const size = footprint(layer)
  switch (mode) {
    case 'left': return { x: bounds.x }
    case 'center-h': return { x: bounds.x + (bounds.width - size.width) / 2 }
    case 'right': return { x: bounds.x + bounds.width - size.width }
    case 'top': return { y: bounds.y }
    case 'center-v': return { y: bounds.y + (bounds.height - size.height) / 2 }
    case 'bottom': return { y: bounds.y + bounds.height - size.height }
  }
}

export const ALIGN_MODES: ReadonlyArray<{ mode: AlignMode; label: string; description: string }> = [
  { mode: 'left', label: '左对齐', description: '贴齐左边' },
  { mode: 'center-h', label: '水平居中', description: '水平居中' },
  { mode: 'right', label: '右对齐', description: '贴齐右边' },
  { mode: 'top', label: '顶对齐', description: '贴齐顶部' },
  { mode: 'center-v', label: '垂直居中', description: '垂直居中' },
  { mode: 'bottom', label: '底对齐', description: '贴齐底部' },
]

/** 只产生实际变化的补丁；已对齐时返回空数组。 */
export function buildAlignPatches(
  layers: readonly EditorLayer[],
  bounds: Bounds,
  mode: AlignMode,
): readonly DocumentPatch[] {
  const patches: DocumentPatch[] = []
  for (const layer of layers) {
    const target = alignTarget(layer, bounds, mode)
    if (target.x !== undefined && target.x !== layer.transform.x) {
      patches.push({ op: 'replace', path: ['layers', layer.id, 'transform', 'x'], value: target.x })
    }
    if (target.y !== undefined && target.y !== layer.transform.y) {
      patches.push({ op: 'replace', path: ['layers', layer.id, 'transform', 'y'], value: target.y })
    }
  }
  return patches
}

function canvasBounds(document: EditorDocument): Bounds {
  return { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height }
}

export function registerAlignToCanvas(): void {
  registerDesignAction({
    kind: 'align-to-canvas',
    label: '对齐到画布',
    matches: (context) => context.selection.length > 0,
    candidates(context: DesignActionContext) {
      const layers = context.selection
        .map((id) => context.document.layers[id])
        .filter((layer): layer is EditorLayer => Boolean(layer))
      const bounds = canvasBounds(context.document)
      return ALIGN_MODES.map(({ mode, label, description }) => ({
        kind: 'align-to-canvas',
        label,
        description: description + '（参照：画布）',
        expand: () => buildAlignPatches(layers, bounds, mode),
      }))
    },
  })
}

export function registerAlignToSelectionBounds(): void {
  registerDesignAction({
    kind: 'align-to-selection-bounds',
    label: '选区内对齐',
    // 至少两个才有"互相"可言；一个图层对齐到自身没有意义。
    matches: (context) => context.selection.filter((id) => Boolean(context.document.layers[id])).length >= 2,
    candidates(context: DesignActionContext) {
      const layers = context.selection
        .map((id) => context.document.layers[id])
        .filter((layer): layer is EditorLayer => Boolean(layer))
      const bounds = selectionBounds(layers)
      if (!bounds) return []
      return ALIGN_MODES.map(({ mode, label, description }) => ({
        kind: 'align-to-selection-bounds',
        label,
        description: description + '（参照：选中项包围盒）',
        expand: () => buildAlignPatches(layers, bounds, mode),
      }))
    },
  })
}
