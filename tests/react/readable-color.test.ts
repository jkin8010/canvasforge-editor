import { describe, expect, it } from 'vitest'

import { readableStrokeColor } from '../../src/react/path/readable-color.js'

describe('readableStrokeColor', () => {
  it('keeps a colour that already contrasts', () => {
    expect(readableStrokeColor('#c23a2a', '#ffffff')).toBe('#c23a2a')
  })

  it('flips white to black on a white canvas', () => {
    expect(readableStrokeColor('#ffffff', '#ffffff')).toBe('#000000')
  })

  it('flips black to white on a dark canvas', () => {
    expect(readableStrokeColor('#000000', '#111111')).toBe('#ffffff')
  })

  it('expands three-digit hex before judging', () => {
    expect(readableStrokeColor('#fff', '#fff')).toBe('#000000')
  })

  it('leaves unparseable input alone', () => {
    expect(readableStrokeColor('transparent', '#ffffff')).toBe('transparent')
  })
})
