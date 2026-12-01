import { describe, expect, it, vi } from 'vitest'

import { createEmptyDocument } from '../../src/core/index.js'
import type { EditorEngine } from '../../src/engine/contract.js'
import type { BackgroundPreviewMode } from '../../src/engine/types.js'
import {
  BACKGROUND_PREVIEW_MODES,
  DEFAULT_BACKGROUND_PREVIEW,
} from '../../src/engine/types.js'
import {
  applyBackgroundPreview,
  documentBackgroundFill,
  initialBackgroundPreview,
  isTransparentBackdrop,
  resolveBackgroundPreviewFill,
} from '../../src/engine/background-preview.js'

/** CUT-07-BACKDROP-01：背景预览模式映射（仅视图，不写文档/History）。 */

function documentBackground(color: string): ReturnType<typeof createEmptyDocument>['canvas']['background'] {
  return { kind: 'solid', color } as never
}

describe('background preview mode mapping', () => {
  it('exposes document plus transparent/black/white and custom modes with document as the default', () => {
    expect(BACKGROUND_PREVIEW_MODES).toEqual(['document', 'transparent', 'black', 'white', 'custom-color', 'custom-image'])
    expect(DEFAULT_BACKGROUND_PREVIEW).toBe('document')
    expect(initialBackgroundPreview()).toBe('document')
    expect(isTransparentBackdrop('transparent')).toBe(true)
    for (const mode of ['document', 'black', 'white'] as const) expect(isTransparentBackdrop(mode)).toBe(false)
  })

  it('maps each mode to the engine background fill', () => {
    const background = documentBackground('#ffffff')
    expect(resolveBackgroundPreviewFill('document', background)).toEqual({ visible: true, fill: '#ffffff' })
    expect(resolveBackgroundPreviewFill('transparent', background)).toEqual({ visible: false, fill: 'transparent' })
    expect(resolveBackgroundPreviewFill('black', background)).toEqual({ visible: true, fill: '#000000' })
    expect(resolveBackgroundPreviewFill('white', background)).toEqual({ visible: true, fill: '#ffffff' })
    expect(resolveBackgroundPreviewFill('custom-color', background)).toEqual({ visible: false, fill: 'transparent' })
    expect(resolveBackgroundPreviewFill('custom-image', background)).toEqual({ visible: false, fill: 'transparent' })
    // 文档背景与渲染器 paintColor 同口径：非 solid 一律黑。
    expect(resolveBackgroundPreviewFill('document', { kind: 'linear-gradient' } as never)).toEqual({ visible: true, fill: '#000000' })
    expect(documentBackgroundFill(documentBackground('#123456'))).toBe('#123456')
  })

  it('forwards each mode to the engine via the optional view method', () => {
    const calls: BackgroundPreviewMode[] = []
    const engine = { setBackgroundPreview: vi.fn((mode: BackgroundPreviewMode) => { calls.push(mode) }) } as unknown as Pick<EditorEngine, 'setBackgroundPreview'>
    for (const mode of BACKGROUND_PREVIEW_MODES) applyBackgroundPreview(engine, mode)
    expect(calls).toEqual([...BACKGROUND_PREVIEW_MODES])
    expect(engine.setBackgroundPreview).toHaveBeenCalledTimes(6)
    // 引擎未实现/为空时安全忽略（Fabric 可缺失该方法）。
    applyBackgroundPreview({} as Pick<EditorEngine, 'setBackgroundPreview'>, 'transparent')
    applyBackgroundPreview(null, 'black')
    applyBackgroundPreview(undefined, 'white')
  })

  it('never touches document patches or history (view-only helper)', () => {
    const applyPatches = vi.fn()
    const engine = {
      setBackgroundPreview: vi.fn(),
      applyPatches,
      setDocument: vi.fn(),
    }
    applyBackgroundPreview(engine as never, 'transparent')
    applyBackgroundPreview(engine as never, 'black')
    applyBackgroundPreview(engine as never, 'document')
    expect(applyPatches).not.toHaveBeenCalled()
    expect(engine.setDocument).not.toHaveBeenCalled()
    expect(engine.setBackgroundPreview).toHaveBeenCalledTimes(3)
  })
})
