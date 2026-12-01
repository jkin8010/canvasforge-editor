/**
 * 测试环境补丁：给 jsdom 用例补上可用的 `localStorage`。
 *
 * Node 22+ 在全局暴露 `localStorage`，但未传 `--localstorage-file` 时不可用；
 * 该全局会遮蔽 jsdom 自带的实现，导致依赖 `globalThis.localStorage` 的用例拿到
 * `undefined`。这里只在确实缺失时装一个内存实现，不改变浏览器行为，也不影响
 * 不使用 localStorage 的用例。
 */
import { beforeEach } from 'vitest'

class MemoryStorage implements Storage {
  readonly #entries = new Map<string, string>()

  get length(): number {
    return this.#entries.size
  }

  clear(): void {
    for (const key of this.#entries.keys()) Reflect.deleteProperty(this, key)
    this.#entries.clear()
  }

  getItem(key: string): string | null {
    return this.#entries.has(key) ? this.#entries.get(key)! : null
  }

  key(index: number): string | null {
    return [...this.#entries.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.#entries.delete(key)
    Reflect.deleteProperty(this, String(key))
  }

  setItem(key: string, value: string): void {
    this.#entries.set(String(key), String(value))
    // 与浏览器 Storage 一致：键同时是可枚举的自有属性。
    Object.defineProperty(this, String(key), {
      value: String(value),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
}

const missing = (): boolean => {
  try {
    return typeof (globalThis as { localStorage?: Storage }).localStorage === 'undefined'
  } catch {
    return true
  }
}

let installed: MemoryStorage | undefined

function install(): void {
  if (!missing()) return
  installed ??= new MemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: installed, configurable: true, writable: true })
  if (typeof window !== 'undefined' && (window as unknown) !== (globalThis as unknown)) {
    Object.defineProperty(window, 'localStorage', { value: installed, configurable: true, writable: true })
  }
}

install()

// 其他用例可能替换/清除全局 storage；每条用例开始前确认一次，避免顺序相关。
beforeEach(() => {
  install()
})