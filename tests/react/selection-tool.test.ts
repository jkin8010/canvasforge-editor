import { describe, expect, it } from 'vitest'

import { enUS } from '../../src/i18n/bundles/en-US.js'
import { zhCN } from '../../src/i18n/bundles/zh-CN.js'
import {
  createSelectionToolPlugin,
  SELECTION_TOOL_PLUGIN_ID,
  selectionToolPresentation,
} from '../../src/react/plugins/builtin/selection-tool.js'

describe('selection tool presentation (CUT-01C phase 1)', () => {
  it('registers canvasforge.builtin.selection through the presentation mechanism', () => {
    expect(selectionToolPresentation.toolId).toBe('canvasforge.builtin.selection')
    expect(selectionToolPresentation.labelKey).toBe('tool.canvasforge.builtin.selection.label')
    expect(SELECTION_TOOL_PLUGIN_ID).toBe('canvasforge.builtin.selection-tool')
    const plugin = createSelectionToolPlugin()
    expect(plugin.id).toBe(SELECTION_TOOL_PLUGIN_ID)
    expect(typeof plugin.setup).toBe('function')
  })

  it('resolves the tool label from both base language bundles', () => {
    expect(zhCN.tool.canvasforge.builtin.selection.label).toBe('选区')
    expect(enUS.tool.canvasforge.builtin.selection.label).toBe('Selection')
  })
})
