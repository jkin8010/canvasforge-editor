import { describe, expect, it } from 'vitest'

import {
  DEFAULT_EXPORT_OPTIONS,
  describeExportError,
  exportExtensionFor,
  exportQualityFor,
  isExportQualityEffective,
  renderExportFileName,
  safeExportFileName,
  toExportBackground,
} from '../../src/react/export/export-options.js'

/**
 * 导出选项模型。
 *
 * 这些规则以前散落在宿主里，导致"PNG 档位是否有效""扩展名怎么来"各写一份。
 * 现在集中在编辑器侧，用测试把语义钉住。
 */

describe('export options', () => {
  it('maps formats to extensions', () => {
    expect(exportExtensionFor('image/png')).toBe('png')
    expect(exportExtensionFor('image/jpeg')).toBe('jpg')
    expect(exportExtensionFor('image/webp')).toBe('webp')
  })

  it('treats only jpeg as lossy', () => {
    expect(isExportQualityEffective('image/jpeg')).toBe(true)
    expect(isExportQualityEffective('image/png')).toBe(false)
    expect(isExportQualityEffective('image/webp')).toBe(true)
  })

  it('returns a quality number only when the format uses it', () => {
    expect(exportQualityFor('image/jpeg', 'original')).toBe(95)
    expect(exportQualityFor('image/jpeg', 'small')).toBe(50)
    // 无损格式给 undefined，避免传一个不起作用的参数。
    expect(exportQualityFor('image/png', 'high')).toBeUndefined()
  })

  it('renders the file name template', () => {
    const now = new Date(2026, 10, 6, 9, 5, 7)
    expect(renderExportFileName('canvasforge-[filename]-[datetime]', '主图.png', now)).toBe('canvasforge-主图.png-20261106-090507')
    expect(renderExportFileName('[date]-x', 'a', now)).toBe('20261106-x')
  })

  it('falls back to the document name when the template renders empty', () => {
    expect(renderExportFileName('   ', '主图', new Date())).toBe('主图')
  })

  it('strips characters that cannot appear in a file name', () => {
    expect(safeExportFileName('a/b:c*d?"e"<f>|g')).toBe('a_b_c_d__e__f__g')
    // 控制字符也要清掉，否则某些系统上文件名无法创建。
    expect(safeExportFileName('a\u0000b\u001fc')).toBe('a_b_c')
    expect(safeExportFileName('   ', 'fallback')).toBe('fallback')
  })

  it('explains each export error kind', () => {
    expect(describeExportError('unavailable')).toContain('WASM')
    expect(describeExportError('unsupported')).toContain('不支持')
    expect(describeExportError('missing-assets')).toContain('资源')
    // 未知码也要有兜底文案，不能把空串丢给界面。
    expect(describeExportError('failed')).toContain('重试')
    // 有 detail 时附在后面。
    expect(describeExportError('missing-assets', 'a.png')).toContain('a.png')
  })

  it('translates panel background choices', () => {
    expect(toExportBackground({ ...DEFAULT_EXPORT_OPTIONS, background: 'document' })).toEqual({ kind: 'document' })
    expect(toExportBackground({ ...DEFAULT_EXPORT_OPTIONS, background: 'transparent' })).toEqual({ kind: 'transparent' })
    expect(toExportBackground({ ...DEFAULT_EXPORT_OPTIONS, background: 'custom-color', customColor: '#123456' }))
      .toEqual({ kind: 'custom-color', color: '#123456' })
    // 缺色时给白色兜底，而不是把 undefined 传下去。
    expect(toExportBackground({ ...DEFAULT_EXPORT_OPTIONS, background: 'custom-color' }))
      .toEqual({ kind: 'custom-color', color: '#ffffff' })
  })
})
