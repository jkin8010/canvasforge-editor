/** E6-APNG-04：APNG 导出的 loop 映射 / 安全文件名。 */
export type ApngLoopSelection = 'keep' | 'infinite' | '1' | '2' | '3' | '5'

export const APNG_LOOP_SELECTIONS: readonly ApngLoopSelection[] = ['keep', 'infinite', '1', '2', '3', '5']

/** Keep ⇒ undefined；Infinite ⇒ 0；其余数字字符串 ⇒ 数值。 */
export function apngLoopSelectionToCount(selection: ApngLoopSelection): number | undefined {
  if (selection === 'keep') return undefined
  if (selection === 'infinite') return 0
  return Number(selection)
}

/** 下载文件名：去掉路径/控制字符/Windows 保留字符，保证 .apng 后缀。 */
export function safeApngFileName(name: string): string {
  const base = name
    .replace(/\.(apng|png|jpe?g|gif|webp)$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120)
  /*
   * 用 .png 而不是 .apng：APNG 就是 PNG 的动画扩展，官方建议沿用 .png，
   * 系统与看图工具都能识别；.apng 常被当成未知类型。
   */
  return `${base || 'animation'}.png`
}

export function downloadApngBlob(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined') return
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = safeApngFileName(fileName)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
