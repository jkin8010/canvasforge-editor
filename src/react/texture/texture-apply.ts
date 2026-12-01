/**
 * 贴图应用编排（TEX-01）。
 *
 * 与 `warp-apply.ts` 同一纪律：应用是唯一会写文档的动作。顺序固定——
 *
 *   1. 会话必须仍在 editing，身份未变；
 *   2. 文档 revision 必须等于进入草稿时的 `baseRevision`；
 *   3. 交给 Processor 做 Rust 合成（失败保留草稿，不写文档）；
 *   4. 落盘前**再校验一次** revision 与草稿修订号（异步期间文档可能已被改）。
 *
 * 之所以前后各校验一次：合成是异步的，期间用户完全可能在别处又改了一次文档；
 * 只校验开头会写出覆盖别人编辑的结果。
 */

import type { AssetResult } from '../../processor/index.js'
import type { ImageProcessor } from '../../processor/index.js'
import type { TextureCompositeInput } from '../../processor/index.js'
import type { TextureDraftDefinition } from '../../core/index.js'
import { isTextureResultFresh, type TextureSessionState } from './texture-session.js'

/** 应用所需的宿主能力（Provider 注入；测试可用假实现）。 */
export interface TextureApplyHost {
  readonly currentRevision: () => number
  readonly readAsset: (assetId: string) => Promise<{ blob: Blob; width: number; height: number; mimeType: string } | undefined>
  readonly commit: (layerId: string, result: AssetResult, label: string) => Promise<void>
}

export type TextureApplyFailure =
  | 'inactive'
  | 'staleRevision'
  | 'targetChanged'
  | 'missingAsset'
  | 'missingTexture'
  | 'unsupported'
  | 'processorFailed'

export type TextureApplyOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: TextureApplyFailure; readonly message?: string }

/** 把刷卡方向契约翻译成 Processor 的几何形状。 */
export function toProcessorGeometry(draft: TextureDraftDefinition): TextureCompositeInput['geometry'] | undefined {
  if (draft.projection === 'plane') {
    if (!draft.plane) return undefined
    return {
      mode: 'plane',
      plane: {
        offset: { ...draft.plane.offset },
        scale: { ...draft.plane.scale },
        rotation: draft.plane.rotation,
      },
    }
  }
  if (!draft.quad) return undefined
  return {
    mode: 'quad',
    quad: {
      topLeft: { ...draft.quad.topLeft },
      topRight: { ...draft.quad.topRight },
      bottomRight: { ...draft.quad.bottomRight },
      bottomLeft: { ...draft.quad.bottomLeft },
    },
  }
}

/**
 * 执行一次贴图应用。不抛异常：所有失败以 `reason` 返回，调用方据此提示并**保留草稿**。
 */
export async function applyTextureDraft(
  state: TextureSessionState,
  processor: ImageProcessor | undefined,
  host: TextureApplyHost,
): Promise<TextureApplyOutcome> {
  if (state.status !== 'editing' || !state.draft || !state.identity) return { ok: false, reason: 'inactive' }
  const { draft, identity } = state

  const revision = host.currentRevision()
  if (String(revision) !== identity.baseRevision) return { ok: false, reason: 'staleRevision' }
  if (draft.layerId !== identity.layerId
    || draft.sourceAssetId !== identity.sourceAssetId
    || draft.sourceRevision !== identity.sourceRevision
    || draft.textureAssetId !== identity.textureAssetId
    || draft.textureRevision !== identity.textureRevision) {
    return { ok: false, reason: 'targetChanged' }
  }

  if (!processor) return { ok: false, reason: 'unsupported' }
  if (!processor.textureComposite) return { ok: false, reason: 'unsupported' }

  const geometry = toProcessorGeometry(draft)
  if (!geometry) return { ok: false, reason: 'targetChanged' }

  const source = await host.readAsset(identity.sourceAssetId)
  if (!source) return { ok: false, reason: 'missingAsset' }
  const texture = await host.readAsset(identity.textureAssetId)
  if (!texture) return { ok: false, reason: 'missingTexture' }
  const mask = draft.maskAssetId ? await host.readAsset(draft.maskAssetId) : undefined

  let result: AssetResult
  try {
    const input: TextureCompositeInput = {
      source: {
        assetId: identity.sourceAssetId,
        blob: source.blob,
        width: source.width,
        height: source.height,
        mimeType: source.mimeType,
      },
      texture: {
        assetId: identity.textureAssetId,
        blob: texture.blob,
        width: texture.width,
        height: texture.height,
        mimeType: texture.mimeType,
      },
      textureSize: { ...draft.textureSize },
      geometry,
      opacity: draft.opacity,
      blendMode: draft.blendMode,
      ...(mask
        ? {
          mask: {
            assetId: draft.maskAssetId as string,
            blob: mask.blob,
            width: mask.width,
            height: mask.height,
            mimeType: mask.mimeType,
          },
        }
        : {}),
    }
    result = await processor.textureComposite(input)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/UNSUPPORTED_OPERATION|not available|unavailable/i.test(message)) {
      return { ok: false, reason: 'unsupported', message }
    }
    return { ok: false, reason: 'processorFailed', message }
  }

  if (host.currentRevision() !== revision || !isTextureResultFresh(state, {
    documentId: identity.documentId,
    layerId: identity.layerId,
    textureAssetId: identity.textureAssetId,
    textureRevisionNumber: draft.textureRevisionNumber,
    algorithmVersion: draft.algorithmVersion,
  })) {
    return { ok: false, reason: 'staleRevision' }
  }

  await host.commit(identity.layerId, result, 'Apply texture')
  return { ok: true }
}

/** 进入贴图的前置检查结果。 */
export type TextureEntryReason = 'noLayer' | 'notImage' | 'locked' | 'noSourceAsset' | 'svgSource' | 'missingDimension'

export type TextureEntryCheck =
  | { readonly ok: true; readonly identity: import('./texture-session.js').TextureSessionIdentity; readonly draft: TextureDraftDefinition }
  | { readonly ok: false; readonly reason: TextureEntryReason }

/**
 * 由当前文档与选定纹理建立草稿。
 *
 * 默认用 `plane` 模式把纹理铺满目标区域——这是最容易理解、也最常用的起点。
 */
export function createTextureEntry(
  document: { readonly id: string; readonly layers: Record<string, unknown>; readonly assets: Record<string, { width?: number; height?: number; mimeType?: string; checksum?: string } | undefined>; readonly metadata: { readonly revision?: number } },
  layerId: string,
  texture: { readonly assetId: string; readonly revision: string; readonly width: number; readonly height: number },
): TextureEntryCheck {
  const layer = document.layers[layerId] as { type?: string; locked?: boolean; assetId?: string } | undefined
  if (!layer) return { ok: false, reason: 'noLayer' }
  if (layer.type !== 'image' || !layer.assetId) return { ok: false, reason: 'notImage' }
  if (layer.locked === true) return { ok: false, reason: 'locked' }

  const asset = document.assets[layer.assetId]
  if (!asset) return { ok: false, reason: 'noSourceAsset' }
  if (asset.mimeType === 'image/svg+xml') return { ok: false, reason: 'svgSource' }
  const width = asset.width
  const height = asset.height
  if (!(typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0)) {
    return { ok: false, reason: 'missingDimension' }
  }

  const identity = {
    documentId: document.id,
    layerId,
    sourceAssetId: layer.assetId,
    sourceRevision: asset.checksum ?? '',
    textureAssetId: texture.assetId,
    textureRevision: texture.revision,
    baseRevision: String(document.metadata.revision ?? 0),
  }

  const draft: TextureDraftDefinition = {
    layerId,
    sourceAssetId: layer.assetId,
    sourceRevision: asset.checksum ?? '',
    textureAssetId: texture.assetId,
    textureRevision: texture.revision,
    textureSize: { width: texture.width, height: texture.height },
    bounds: { x: 0, y: 0, width, height },
    projection: 'plane',
    plane: {
      offset: { x: 0, y: 0 },
      // 默认铺满整张图。
      scale: { x: width / texture.width, y: height / texture.height },
      rotation: 0,
    },
    opacity: 1,
    blendMode: 'normal',
    baseRevision: String(document.metadata.revision ?? 0),
    textureRevisionNumber: 0,
    algorithmVersion: 1,
  }

  return { ok: true, identity, draft }
}
