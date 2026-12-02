/**
 * CLIP-RENDER-01：Photoshop 式裁剪蒙版（clipping）的文档语义。
 *
 * `clipping.enabled` 的图层使用 base 图层的**最终有效 alpha**（base 自身 alpha × mask ×
 * opacity，不含 base RGB）裁剪自身 alpha；自身 mask/opacity 继续作用。base 正常渲染。
 */
import type { EditorDocument, EditorLayer } from '../document/types.js'

export type ClippingDiagnosticCode = 'CLIPPING_NO_BASE' | 'CLIPPING_SELF' | 'CLIPPING_CYCLE' | 'CLIPPING_BASE_MISSING'

export interface ClippingResolution {
  readonly enabled: boolean
  readonly baseLayerId?: string
  readonly diagnostic?: { readonly code: ClippingDiagnosticCode; readonly message: string }
}

function siblings(document: EditorDocument, parentId: string | null): readonly string[] {
  if (!parentId) return document.rootLayerIds
  const parent = document.layers[parentId]
  return parent?.type === 'group' ? parent.childIds : []
}

/** 同父级绘制顺序中紧邻下方（数组前一项）的可见图层。 */
export function findClippingBaseBelow(document: EditorDocument, layerId: string, visited: Set<string> = new Set()): string | undefined {
  const layer = document.layers[layerId]
  if (!layer) return undefined
  if (visited.has(layerId)) return undefined
  visited.add(layerId)
  const order = siblings(document, layer.parentId)
  const index = order.indexOf(layerId)
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = document.layers[order[cursor]!]
    if (!candidate || candidate.visible === false) continue
    return candidate.id
  }
  return undefined
}

export function resolveClippingBase(document: EditorDocument, layerId: string): ClippingResolution {
  const layer = document.layers[layerId]
  if (!layer?.clipping?.enabled) return { enabled: false }
  const explicit = layer.clipping.baseLayerId
  if (explicit === layerId) return { enabled: true, diagnostic: { code: 'CLIPPING_SELF', message: 'A layer cannot clip to itself.' } }
  const baseLayerId = explicit ?? findClippingBaseBelow(document, layerId)
  if (!baseLayerId) return { enabled: true, diagnostic: { code: 'CLIPPING_NO_BASE', message: 'No visible layer below to use as clipping base.' } }
  if (!document.layers[baseLayerId]) return { enabled: true, baseLayerId, diagnostic: { code: 'CLIPPING_BASE_MISSING', message: `Clipping base layer does not exist: ${baseLayerId}` } }
  // 循环检测：沿 clipping chain 前进，若回到起点/重复则拒绝整条链的裁剪。
  const seen = new Set<string>([layerId])
  let cursor: string | undefined = baseLayerId
  while (cursor) {
    if (seen.has(cursor)) return { enabled: true, diagnostic: { code: 'CLIPPING_CYCLE', message: 'Clipping chain contains a cycle.' } }
    seen.add(cursor)
    const current: EditorLayer | undefined = document.layers[cursor]
    if (!current?.clipping?.enabled) break
    // 不要给 findClippingBaseBelow 传 seen：cursor 刚被记入 seen，传进去它的首行就会判定
    // 「已访问」并返回 undefined，隐式 base 链永远走不通、混环也检测不出来。
    // 循环由上面的 seen.has(cursor) 统一发现。
    cursor = current.clipping.baseLayerId ?? findClippingBaseBelow(document, cursor)
  }
  return { enabled: true, baseLayerId }
}

/** 所有启用了 clipping 且解析成功的层（供渲染器/诊断使用）。 */
export function clippingLayers(document: EditorDocument): readonly { layerId: string; baseLayerId: string }[] {
  return Object.keys(document.layers).flatMap((layerId) => {
    const resolution = resolveClippingBase(document, layerId)
    // 带诊断的解析（base 缺失/成环）不能出现在这里：调用方会直接 deref document.layers[baseLayerId]。
    return resolution.enabled && resolution.baseLayerId && resolution.diagnostic === undefined
      ? [{ layerId, baseLayerId: resolution.baseLayerId }]
      : []
  })
}
