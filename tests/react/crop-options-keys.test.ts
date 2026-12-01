// @vitest-environment jsdom
// 0.3.0-alpha：裁切参数栏在 window 捕获阶段监听按键，必须把菜单栏的激活语义让出去。
import { describe, expect, it } from 'vitest'

import { defersToMenuBar } from '../../src/react/plugins/builtin/crop-options.js'

function bar(): HTMLElement {
  const root = document.createElement('div')
  root.className = 'canvasforge-menu-bar'
  const item = document.createElement('button')
  root.appendChild(item)
  document.body.appendChild(root)
  return item
}

describe('defersToMenuBar', () => {
  it('defers Enter and Space pressed inside the menu bar', () => {
    const item = bar()
    // 菜单项按回车是『激活这一项』，不是『应用裁切』。
    expect(defersToMenuBar({ key: 'Enter', target: item })).toBe(true)
    expect(defersToMenuBar({ key: ' ', target: item })).toBe(true)
    expect(defersToMenuBar({ key: ' ', target: item.parentElement })).toBe(true)
  })

  it('keeps Escape, so a closed menu still cancels the crop', () => {
    const item = bar()
    // 菜单收起后焦点会被还给菜单按钮，此时 Esc 必须继续落到『取消裁切/退出 Trim』。
    expect(defersToMenuBar({ key: 'Escape', target: item })).toBe(false)
  })

  it('keeps Enter and Space pressed anywhere else', () => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    expect(defersToMenuBar({ key: 'Enter', target: outside })).toBe(false)
    expect(defersToMenuBar({ key: ' ', target: null })).toBe(false)
    // window 上的按键（target 是 window）不是 Element：不能因此吞掉应用裁切。
    expect(defersToMenuBar({ key: 'Enter', target: window })).toBe(false)
  })
})
