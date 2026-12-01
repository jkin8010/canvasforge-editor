/**
 * M13：为 Rust 渲染准备字体字节。
 *
 * Rust 渲染器不内嵌字体，需要调用方给 TTF/OTF 字节。客户端要保证
 * **预览用的字体与画布上看到的是同一份文件**，所以这里只从自托管目录取，
 * 不回退 CDN——回退 CDN 会让预览的字形与导出不一致，正是要消除的问题。
 */

import { fontFiles, findFont } from './font-catalog.js'
import { getFontBasePath } from './font-loader.js'

const cache = new Map<string, Promise<string | undefined>>()

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

/**
 * 读取某个字体族的字体字节（base64）。
 *
 * 按字重从高到低尝试：渲染器只接受单份字体文件，取到哪一档就用哪一档，
 * 并在返回值里带上实际字重，便于调用方如实告知用户。
 */
export async function loadFontBase64(
  family: string,
  options: { basePath?: string; preferredWeight?: number } = {},
): Promise<{ base64: string; file: string; weight: number } | undefined> {
  const definition = findFont(family)
  if (!definition || !definition.loadable) return undefined

  const basePath = options.basePath ?? getFontBasePath()
  const files = fontFiles(definition)
  if (files.length === 0) return undefined

  const preferred = options.preferredWeight
  const order = files
    .map((file, index) => ({ file, weight: definition.weights[index] as number }))
    .sort((left, right) => {
      if (preferred === undefined) return 0
      return Math.abs(left.weight - preferred) - Math.abs(right.weight - preferred)
    })

  for (const candidate of order) {
    const key = basePath + '/' + candidate.file
    let pending = cache.get(key)
    if (!pending) {
      pending = (async () => {
        try {
          const response = await fetch(key)
          if (!response.ok) return undefined
          return bytesToBase64(new Uint8Array(await response.arrayBuffer()))
        } catch {
          return undefined
        }
      })()
      cache.set(key, pending)
    }
    const base64 = await pending
    if (base64) return { base64, file: candidate.file, weight: candidate.weight }
  }
  return undefined
}

/** 依次尝试若干字体族，返回第一个能读到的。 */
export async function loadFirstAvailableFont(
  families: readonly string[],
  options: { basePath?: string } = {},
): Promise<{ base64: string; family: string; file: string } | undefined> {
  for (const family of families) {
    const loaded = await loadFontBase64(family, options)
    if (loaded) return { base64: loaded.base64, family, file: loaded.file }
  }
  return undefined
}

/** 仅供测试：清空缓存。 */
export function resetFontByteCache(): void {
  cache.clear()
}
