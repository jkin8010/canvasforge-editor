// 0.3.0-alpha：内置动作的启用门禁必须与画布/面板的既有语义一致。
import { describe, expect, it } from 'vitest'

import { createBuiltinActions } from '../../src/react/actions/builtin.js'
import { isActionEnabled } from '../../src/react/actions/registry.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'

type FakeContext = {
  editTarget: unknown
  document: unknown
  cropFrame: unknown
  trimEditing: boolean
  warpSession: { status: string }
  textureSession: { status: string }
}

const actions = createBuiltinActions()
const action = (id: string) => actions.find((entry) => entry.id === id)!
const enabled = (id: string, context: FakeContext) =>
  isActionEnabled(action(id), context as unknown as EditorContextValue)

function context(overrides: Partial<FakeContext> = {}): FakeContext {
  return {
    editTarget: null,
    document: { layers: {} },
    cropFrame: null,
    trimEditing: false,
    warpSession: { status: 'idle' },
    textureSession: { status: 'idle' },
    ...overrides,
  }
}

describe('builtin action guards', () => {
  it('keeps warp and texture cancel disabled while an apply is in flight', () => {
    // applying 期间取消会留下半提交文档：面板一直禁用，菜单不能例外。
    expect(enabled('layer.warp.cancel', context({ warpSession: { status: 'editing' } }))).toBe(true)
    expect(enabled('layer.warp.cancel', context({ warpSession: { status: 'applying' } }))).toBe(false)
    expect(enabled('layer.texture.cancel', context({ textureSession: { status: 'editing' } }))).toBe(true)
    expect(enabled('layer.texture.cancel', context({ textureSession: { status: 'applying' } }))).toBe(false)
  })

  it('keeps selection commands available in document scope', () => {
    // editTarget === null 表示文档级作用域，选区照样可用（快捷键一直如此）。
    expect(enabled('select.all', context())).toBe(true)
    expect(enabled('select.invert', context({ editTarget: { layerId: 'a', kind: 'content' } }))).toBe(true)
  })

  it('requires a mask asset for mask scope selection', () => {
    const maskTarget = { layerId: 'a', kind: 'mask' }
    expect(enabled('select.all', context({ editTarget: maskTarget }))).toBe(false)
    expect(enabled('select.all', context({
      editTarget: maskTarget,
      document: { layers: { a: { mask: { assetId: 'm' } } } },
    }))).toBe(true)
  })

  it('does not run the destructive crop while Trim editing is active', () => {
    const frame = { x: 0, y: 0, width: 8, height: 8 }
    expect(enabled('image.crop.apply', context({ cropFrame: frame }))).toBe(true)
    const trimmable = context({ cropFrame: frame, trimEditing: true })
    expect(enabled('image.crop.apply', trimmable)).toBe(false)
    expect(action('image.crop.apply').disabledReason?.(trimmable as unknown as EditorContextValue))
      .toBe('editor.menu.reason.trimEditing')
    // 取消必须仍然可用，否则 Trim 模式下没有出口。
    expect(enabled('image.crop.cancel', context({ trimEditing: true }))).toBe(true)
  })
})
