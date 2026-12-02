// I18N-01b：内置面板/工具的 titleKey/labelKey 必须落在规范命名空间，且在两个基础语言包里都能解析。
import { describe, expect, it } from 'vitest'

import type { PanelDefinition, ToolPresentationDefinition } from '../../src/react/plugins/types.js'
import { createI18n, createMemoryLocaleStorage } from '../../src/i18n/index.js'
import { adjustmentsPanelDefinition } from '../../src/react/plugins/builtin/adjustments-panel.js'
import { channelsPanelDefinition } from '../../src/react/plugins/builtin/channels-panel.js'
import { historyPanelDefinition } from '../../src/react/plugins/builtin/history-panel.js'
import { layersPanelDefinition } from '../../src/react/plugins/builtin/layers-panel.js'
import { masksPanelDefinition } from '../../src/react/plugins/builtin/masks-panel.js'
import { propertiesPanelDefinition } from '../../src/react/plugins/builtin/properties-panel.js'
import { moveToolPresentation } from '../../src/react/plugins/builtin/move-tool.js'
import { maskBrushToolPresentation } from '../../src/react/plugins/builtin/mask-brush-tool.js'
import { shapeToolPresentations } from '../../src/react/plugins/builtin/shape-tools.js'
import { imageToolPresentation } from '../../src/react/plugins/builtin/image-tool.js'

const PANELS: readonly PanelDefinition[] = [
  adjustmentsPanelDefinition,
  channelsPanelDefinition,
  historyPanelDefinition,
  layersPanelDefinition,
  masksPanelDefinition,
  propertiesPanelDefinition,
]

const TOOLS: readonly ToolPresentationDefinition[] = [
  moveToolPresentation,
  maskBrushToolPresentation,
  ...shapeToolPresentations,
  imageToolPresentation,
]

function i18nFor(locale: string) {
  return createI18n({
    locale,
    browserLocale: locale,
    storage: createMemoryLocaleStorage(),
    // 缺 key 抛错：key 拼错会在这里直接失败，而不是静默回退。
    strict: true,
  })
}

describe('built-in panel and tool i18n keys', () => {
  it('declares a titleKey in the panel namespace for every built-in panel', () => {
    for (const panel of PANELS) {
      expect(panel.titleKey, `${panel.id} must declare titleKey`).toBeDefined()
      expect(panel.titleKey!.startsWith('panel.canvasforge.builtin.')).toBe(true)
    }
  })

  it('declares a labelKey in the tool namespace for every built-in tool', () => {
    for (const tool of TOOLS) {
      expect(tool.labelKey, `${tool.toolId} must declare labelKey`).toBeDefined()
      expect(tool.labelKey!.startsWith('tool.canvasforge.builtin.')).toBe(true)
    }
  })

  it('resolves every declared key in both base locales', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      const i18n = i18nFor(locale)
      for (const panel of PANELS) {
        const resolved = i18n.t(panel.titleKey!)
        expect(resolved, `${panel.titleKey} under ${locale}`).not.toBe('')
        expect(resolved).not.toContain('.')
      }
      for (const tool of TOOLS) {
        const resolved = i18n.t(tool.labelKey!)
        expect(resolved, `${tool.labelKey} under ${locale}`).not.toBe('')
        expect(resolved).not.toContain('.')
      }
    }
  })
})
