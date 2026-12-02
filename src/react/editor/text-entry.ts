/**
 * 快捷键与文本录入的判定。
 *
 * provider 的全局快捷键与 MenuBar 的快捷键分发器必须用同一套规则：两处各写一份时，
 * 「Cmd+A 在密码框里全选页面文字」这种分歧只会出现在其中一条路径上，而且很难复现。
 */

/** 文本录入类控件：快捷键必须让开（select/checkbox 不算）。 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true
  if (target.tagName !== 'INPUT') return false
  const type = (target as HTMLInputElement).type
  return type === '' || /^(text|search|email|number|password|url|tel)$/.test(type)
}

/**
 * 任何可输入控件（含 select / checkbox / range）。
 *
 * Delete 这类"删除所选内容"的快捷键要连 select 也让开：用户切完场景/泊位后焦点常在
 * select 上，不豁免就会一边改控件一边删图层。
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable
    || target.tagName === 'INPUT'
    || target.tagName === 'TEXTAREA'
    || target.tagName === 'SELECT'
}
