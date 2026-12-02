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

interface SiblingLookup {
  readonly order: readonly string[]
  readonly position: ReadonlyMap<string, number>
}

/**
 * 同父级绘制顺序的按需建表。链式解析会连续调用 `findBaseBelow`，每次 `siblings().indexOf`
 * 都是 O(N)；缓存父级顺序并把 id→下标一次建成 Map，整条链从 O(N²) 降到 O(N)。
 */
function createSiblingLookup(document: EditorDocument): (parentId: string | null) => SiblingLookup {
  const cache = new Map<string | null, SiblingLookup>()
  return (parentId) => {
    const cached = cache.get(parentId)
    if (cached) return cached
    const order = siblings(document, parentId)
    const position = new Map<string, number>()
    order.forEach((id, index) => {
      if (!position.has(id)) position.set(id, index)
    })
    const lookup = { order, position }
    cache.set(parentId, lookup)
    return lookup
  }
}

function findBaseBelow(
  document: EditorDocument,
  layerId: string,
  lookup: (parentId: string | null) => SiblingLookup,
): string | undefined {
  const layer = document.layers[layerId]
  if (!layer) return undefined
  const { order, position } = lookup(layer.parentId)
  const index = position.get(layerId)
  if (index === undefined) return undefined
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = document.layers[order[cursor]!]
    if (!candidate || candidate.visible === false) continue
    return candidate.id
  }
  return undefined
}

/**
 * 同父级绘制顺序中紧邻下方（数组前一项）的可见图层。
 * 循环检测由 `resolveClippingBase` 的 `seen` 集合统一承担。
 */
export function findClippingBaseBelow(document: EditorDocument, layerId: string): string | undefined {
  return findBaseBelow(document, layerId, createSiblingLookup(document))
}

export function resolveClippingBase(document: EditorDocument, layerId: string): ClippingResolution {
  const layer = document.layers[layerId]
  if (!layer?.clipping?.enabled) return { enabled: false }
  const explicit = layer.clipping.baseLayerId
  if (explicit === layerId) return { enabled: true, diagnostic: { code: 'CLIPPING_SELF', message: 'A layer cannot clip to itself.' } }
  const lookup = createSiblingLookup(document)
  const baseLayerId = explicit ?? findBaseBelow(document, layerId, lookup)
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
    // 循环由上面的 seen.has(cursor) 统一发现：隐式 base 一跳也要继续沿链前进。
    cursor = current.clipping.baseLayerId ?? findBaseBelow(document, cursor, lookup)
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
