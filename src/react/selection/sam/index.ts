export { loadModelBytes, type DownloadProgress, type ModelAsset } from './model-cache.js'
export {
  createSamObjectSelectionProvider,
  SAM_PROVIDER_ID,
  type SamAdapter,
} from './sam-provider.js'
export { createMobileSamAdapter, type MobileSamOptions } from './mobile-sam.js'

import { createSamObjectSelectionProvider } from './sam-provider.js'
import { createMobileSamAdapter } from './mobile-sam.js'

/**
 * 把浏览器抠图接到「对象选择」的 provider 列表。
 *
 * 单独成插件而不是塞进默认列表：权重按需下载，用户在参数面板选中它之前不应该发生
 * 任何网络请求。`supports` 恒为 true 表示"可用"，加载推迟到第一次点击。
 */
export function createSamObjectSelectionPlugin(): import('../../plugins/types.js').ReactEditorPlugin {
  return {
    id: 'canvasforge.builtin.sam-object-selection',
    version: '1.0.0',
    setup(context) {
      return context.registerObjectSelectionProvider(
        createSamObjectSelectionProvider(createMobileSamAdapter()),
      )
    },
  }
}
