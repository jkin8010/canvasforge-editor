declare module '@jsquash/jpeg/encode' {
  export interface MozJpegOptions { quality?: number }
  export function init(module?: unknown, overrides?: { locateFile?: (path: string) => string }): void | Promise<void>
  export default function encode(
    data: { data: Uint8ClampedArray; width: number; height: number },
    options?: MozJpegOptions,
  ): Promise<ArrayBuffer>
}

declare module '@jsquash/webp/encode' {
  export interface WebPEncodeOptions { quality?: number; method?: number; lossless?: number }
  export function init(module?: unknown, overrides?: { locateFile?: (path: string) => string }): void | Promise<void>
  export default function encode(
    data: { data: Uint8ClampedArray; width: number; height: number },
    options?: WebPEncodeOptions,
  ): Promise<ArrayBuffer>
}
