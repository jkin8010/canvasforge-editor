/**
 * 套索草稿的键盘占用标记（CUT-03）。
 *
 * 编辑器在 window 上用**捕获阶段**监听 Backspace/Delete 删除选中图层；套索草稿激活时
 * Backspace 属于"撤销上一个多边形点"。草稿状态在画布视口组件里，因此用一个极小的
 * 模块级标记让全局快捷键知道当前键盘属于套索草稿（避免删图层）。
 */
let active = false

/** 设置套索草稿是否正在占用键盘（视口在草稿出现/消失时同步）。 */
export function setLassoDraftKeyboardActive(value: boolean): void {
  active = value
}

export function isLassoDraftKeyboardActive(): boolean {
  return active
}
