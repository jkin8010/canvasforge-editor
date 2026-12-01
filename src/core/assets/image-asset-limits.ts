/**
 * 图片资产的大小上限。
 *
 * 当前实现把图片读成 data URL 存进文档（base64 约放大 1.33 倍）。一张 7008×4672 的照片
 * 转成字符串约 40MB，浏览器很容易卡死或崩溃。在接入 IndexedDB 分片存储之前，
 * 这里明确拒绝并把上限暴露给宿主去提示用户——而不是等标签页失去响应。
 *
 * 放在编辑器里而不是宿主里：这是**资产存储策略**，换存储方式时只改这一处。
 */

export const MAX_IMAGE_ASSET_BYTES = 32 * 1024 * 1024

/** 该字节数是否在允许范围内。 */
export function isImageAssetSizeAllowed(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes >= 0 && bytes <= MAX_IMAGE_ASSET_BYTES
}

/** 超限时给用户看的一句话；没超限返回 undefined。 */
export function imageAssetSizeNotice(bytes: number): string | undefined {
  if (isImageAssetSizeAllowed(bytes)) return undefined
  const size = `${(bytes / 1048576).toFixed(0)}MB`
  const limit = `${(MAX_IMAGE_ASSET_BYTES / 1048576).toFixed(0)}MB`
  return `图片过大（${size}），当前上限 ${limit}`
}
