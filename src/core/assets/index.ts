export {
  MAX_IMAGE_ASSET_BYTES,
  imageAssetSizeNotice,
  isImageAssetSizeAllowed,
} from './image-asset-limits.js'

export { AssetResolver } from './asset-resolver.js'
export type { AssetResolverOptions, ResolvedAsset } from './asset-resolver.js'

export {
  registerLocalAssetUrl,
  getLocalAssetUrl,
  hasLocalAssetUrl,
  releaseLocalAssetUrl,
  clearLocalAssetUrls,
  registerLocalAssetLoader,
  loadRegisteredLocalAsset,
  resolveDocumentAssetUrl,
} from './local-assets.js'
