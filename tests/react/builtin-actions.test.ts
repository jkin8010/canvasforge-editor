// 0.3.0-alpha：内置动作的启用门禁必须与画布/面板的既有语义一致。
import { describe, expect, it } from 'vitest'

import { createBuiltinActions } from '../../src/react/actions/builtin.js'
import { isActionEnabled } from '../../src/react/actions/registry.js'
import type { EditorContextValue } from '../../src/react/editor/editor-context.js'

type FakeContext = {
  editTarget: unknown
  selection: string[]
  document: unknown
  processor: unknown
  cropFrame: unknown
  cropNoticeKey: string | null
  trimEditing: boolean
  warpSession: { status: string; noticeKey?: string | null; draft?: unknown }
  textureSession: { status: string; noticeKey?: string | null; draft?: unknown; baseline?: unknown }
}

const actions = createBuiltinActions()
const action = (id: string) => actions.find((entry) => entry.id === id)!
const enabled = (id: string, context: FakeContext) =>
  isActionEnabled(action(id), context as unknown as EditorContextValue)

function context(overrides: Partial<FakeContext> = {}): FakeContext {
  return {
    editTarget: null,
    selection: [],
    // 裁切补丁会遍历 layers/guides 并读 transform：夹具必须给全，否则测的是 TypeError。
    document: { canvas: { width: 8, height: 8 }, layers: {}, assets: {}, guides: [] },
    processor: null,
    cropFrame: null,
    cropNoticeKey: null,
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
      document: {
        canvas: { width: 8, height: 8 },
        layers: { a: { type: 'image', assetId: 'src', mask: { assetId: 'm' } } },
        assets: { m: { width: 8, height: 8 } },
      },
    }))).toBe(true)
    // 有蒙版但资产没有尺寸：命令本身会返回 false，菜单也不能亮着。
    expect(enabled('select.all', context({
      editTarget: maskTarget,
      document: {
        canvas: { width: 8, height: 8 },
        layers: { a: { type: 'image', assetId: 'src', mask: { assetId: 'm' } } },
        assets: { m: {} },
      },
    }))).toBe(false)
  })

  it('does not run the destructive crop while Trim editing is active', () => {
    const frame = { x: 1, y: 1, width: 4, height: 4 }
    expect(enabled('image.crop.apply', context({ cropFrame: frame }))).toBe(true)
    const trimmable = context({ cropFrame: frame, trimEditing: true })
    expect(enabled('image.crop.apply', trimmable)).toBe(false)
    expect(action('image.crop.apply').disabledReason?.(trimmable as unknown as EditorContextValue))
      .toBe('editor.menu.reason.trimEditing')
    // 取消必须仍然可用，否则 Trim 模式下没有出口。
    expect(enabled('image.crop.cancel', context({ trimEditing: true }))).toBe(true)
  })

  it('gates warp and texture entry the way the layer context menu does', () => {
    // createWarpEntry 需要 id 与 metadata.revision 建草稿基线。
    const imageLayer = {
      id: 'doc',
      metadata: { revision: 1 },
      canvas: { width: 8, height: 8 },
      layers: { a: { type: 'image', assetId: 'src' } },
      assets: { src: { width: 8, height: 8 } },
    }
    // capability 与可选方法是分开声明的：入口判定两者都要查（后端可能声明了能力却没实现方法）。
    const capable = {
      capabilities: new Set(['local-warp', 'texture-composite']),
      localWarp: () => undefined,
      textureComposite: () => undefined,
    }
    // 没有选中图片图层：菜单不能亮（beginWarp 只会弹一句提示）。
    expect(enabled('layer.warp.begin', context({ processor: capable }))).toBe(false)
    // 没有能力：workspaces 里这些入口本来就不该出现。
    expect(enabled('layer.warp.begin', context({ document: imageLayer, processor: { capabilities: new Set() }, selection: ['a'] }))).toBe(false)
    // 声明了 capability 但没实现方法：草稿开得出来、应用时才失败，必须在入口就拦住。
    expect(enabled('layer.warp.begin', context({
      document: imageLayer,
      processor: { capabilities: new Set(['local-warp']) },
      selection: ['a'],
    }))).toBe(false)
    expect(enabled('layer.texture.begin', context({
      document: imageLayer,
      processor: { capabilities: new Set(['texture-composite']) },
      selection: ['a'],
    }))).toBe(false)
    expect(enabled('layer.warp.begin', context({ document: imageLayer, processor: capable, selection: ['a'] }))).toBe(true)
    expect(enabled('layer.texture.begin', context({ document: imageLayer, processor: capable, selection: ['a'] }))).toBe(true)
    // applying 期间不能开新草稿；applied 之后必须能重新进入（否则一次成功就永久禁用）。
    expect(enabled('layer.warp.begin', context({ document: imageLayer, processor: capable, selection: ['a'], warpSession: { status: 'applying' } }))).toBe(false)
    expect(enabled('layer.warp.begin', context({ document: imageLayer, processor: capable, selection: ['a'], warpSession: { status: 'applied' } }))).toBe(true)
    expect(enabled('layer.texture.begin', context({ document: imageLayer, processor: capable, selection: ['a'], textureSession: { status: 'applied' } }))).toBe(true)
  })

  it('requires a net change before warp or texture can be applied', () => {
    const idleWarp = { status: 'editing', draft: { controlPoints: [{ position: { x: 0, y: 0 }, source: { x: 0, y: 0 } }] } }
    expect(enabled('layer.warp.apply', context({ warpSession: idleWarp }))).toBe(false)
    expect(action('layer.warp.apply').disabledReason?.(context({ warpSession: idleWarp }) as unknown as EditorContextValue))
      .toBe('editor.menu.reason.noWarpChange')
    const movedWarp = { status: 'editing', draft: { controlPoints: [{ position: { x: 2, y: 0 }, source: { x: 0, y: 0 } }] } }
    expect(enabled('layer.warp.apply', context({ warpSession: movedWarp }))).toBe(true)

    const baseline = { projection: 'plane', opacity: 1, blendMode: 'normal', plane: { offset: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0 } }
    const unchanged = { status: 'editing', draft: baseline, baseline }
    expect(enabled('layer.texture.apply', context({ textureSession: unchanged }))).toBe(false)
    expect(enabled('layer.texture.apply', context({ textureSession: { ...unchanged, draft: { ...baseline, opacity: 0.5 } } }))).toBe(true)
  })

  it('does not offer crop apply for an in-place crop', () => {
    // 矩形等于整幅画布 ⇒ createCropPatches 返回 applied: false，参数栏也不给点。
    const inPlace = { x: 0, y: 0, width: 8, height: 8 }
    expect(enabled('image.crop.apply', context({ cropFrame: inPlace }))).toBe(false)
    expect(enabled('image.crop.apply', context({ cropFrame: { x: 1, y: 1, width: 4, height: 4 } }))).toBe(true)
  })

  it('does not advertise Enter as a global crop shortcut', () => {
    // Enter 是裁切/Trim 参数栏的上下文快捷键；写进描述符会让快捷键分发器在输入框里抢走它。
    expect(action('image.crop.apply').shortcut).toBeUndefined()
  })

  it('keeps deselect always available', () => {
    // 取消选择是幂等的：provider 的 Cmd/Ctrl+D 与 Masks 面板都不置灰。
    expect(enabled('select.deselect', context({ editTarget: { layerId: 'a', kind: 'mask' } }))).toBe(true)
  })

  it('names the failing precondition instead of blaming the build', () => {
    // 入口提示要说得清"为什么不能进"：笼统一句"构建不支持"会让用户去查后端。
    const capable = {
      capabilities: new Set(['local-warp', 'texture-composite']),
      localWarp: () => undefined,
      textureComposite: () => undefined,
    }
    const doc = (patch: Record<string, unknown>) => ({
      id: 'doc',
      metadata: { revision: 1 },
      canvas: { width: 8, height: 8 },
      layers: { a: { id: 'a', type: 'image', assetId: 'src' } },
      assets: { src: { width: 8, height: 8 } },
      ...patch,
    })
    const reasonOf = (patch: Record<string, unknown>) =>
      action('layer.warp.begin').disabledReason?.(context({ document: doc(patch), processor: capable, selection: ['a'] }) as unknown as EditorContextValue)

    expect(reasonOf({ layers: { a: { id: 'a', type: 'image', assetId: 'src', locked: true } } }))
      .toBe('editor.menu.reason.layerLocked')
    expect(reasonOf({ assets: {} })).toBe('editor.menu.reason.noSourceAsset')
    expect(reasonOf({ assets: { src: { width: 8, height: 8, mimeType: 'image/svg+xml' } } }))
      .toBe('editor.menu.reason.svgSource')
    expect(reasonOf({ assets: { src: {} } })).toBe('editor.menu.reason.noDimension')
    // 真没问题时不能编理由。
    expect(reasonOf({})).toBeUndefined()
  })

  it('derives the crop reason from the rect instead of building patches', () => {
    // 原地裁切与非法矩形都不是"没画框"：理由要说清是哪一种。
    const inPlace = { x: 0, y: 0, width: 8, height: 8 }
    expect(action('image.crop.apply').disabledReason?.(context({ cropFrame: inPlace }) as unknown as EditorContextValue))
      .toBe('tool.canvasforge.builtin.crop.inPlace')
    const invalid = { x: 0, y: 0, width: 0, height: 4 }
    expect(action('image.crop.apply').disabledReason?.(context({ cropFrame: invalid }) as unknown as EditorContextValue))
      .toBe('tool.canvasforge.builtin.crop.invalid')
    // 没有裁切框时仍然是"先画框"，不能被 rect 判定吞掉。
    expect(action('image.crop.apply').disabledReason?.(context() as unknown as EditorContextValue))
      .toBe('editor.menu.reason.noCropFrame')
  })

  it('reports a failed apply as a generic failure, not the stale notice', async () => {
    // cropNoticeKey 是 run 之前那次 render 的快照：用它报错会永远显示上一条原因。
    const stale = context({
      cropFrame: { x: 1, y: 1, width: 4, height: 4 },
      cropNoticeKey: 'tool.canvasforge.builtin.crop.invalid',
    }) as unknown as Record<string, unknown>
    const run = action('image.crop.apply').run({ ...stale, applyCrop: async () => false } as unknown as EditorContextValue)
    await expect(run).rejects.toThrow('editor.menu.reason.actionFailed')
  })
})


