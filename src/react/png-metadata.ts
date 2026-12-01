import type { PngMetadataResult, PngMetadataSuccess } from '../processor/png-metadata-types.js'

/** E5-PNGMETA-01：Rust 元信息 JSON → 本地化展示行（纯函数，可单测）。 */
export interface PngMetadataRow {
  readonly id: string
  readonly labelKey: string
  readonly value: string
  readonly chunkType?: string
}

export interface PngMetadataSummary {
  readonly crcValid: boolean
  readonly bitDepth: number
  readonly colorType: number
  readonly colorTypeName: string
  readonly highBitDepth: boolean
  readonly rows: readonly PngMetadataRow[]
  readonly textRows: readonly PngMetadataRow[]
  readonly unknownChunks: readonly string[]
  readonly chunkCrcRows: readonly { readonly type: string; readonly valid: boolean }[]
}

function numberText(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

/** 把成功结果映射为面板行；错误由调用方单独处理。 */
export function summarizePngMetadata(result: PngMetadataSuccess): PngMetadataSummary {
  const highBitDepth = result.bitDepth === 16
  const rows: PngMetadataRow[] = [
    { id: 'dimensions', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.dimensions', value: `${result.width} × ${result.height}` },
    { id: 'bitDepth', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.bitDepth', value: `${result.bitDepth}-bit` },
    { id: 'colorType', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.colorType', value: `${result.colorTypeName} (${result.colorType})` },
    ...(highBitDepth ? [{ id: 'hdr', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.hdr', value: '16-bit / HDR' }] : []),
    { id: 'crc', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.crc', value: result.crcValid ? 'valid' : 'invalid' },
  ]
  const textRows: PngMetadataRow[] = result.text.map((entry, index) => ({
    id: `text-${index}`,
    labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.text',
    value: `${entry.keyword}: ${entry.text}`,
    chunkType: entry.chunkType,
  }))
  if (typeof result.gamma === 'number') {
    rows.push({ id: 'gamma', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.gamma', value: numberText(result.gamma), chunkType: 'gAMA' })
  }
  if (result.phys) {
    rows.push({ id: 'phys', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.phys', value: `${result.phys.x} × ${result.phys.y} (${result.phys.unit === 1 ? 'meter' : 'unknown'})`, chunkType: 'pHYs' })
  }
  if (result.srgb) {
    rows.push({ id: 'srgb', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.srgb', value: String(result.srgb.intent), chunkType: 'sRGB' })
  }
  if (result.iccp) {
    rows.push({ id: 'iccp', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.iccp', value: `${result.iccp.name} · ${result.iccp.length} B · ${result.iccp.hash}`, chunkType: 'iCCP' })
  }
  if (result.exif) {
    rows.push({ id: 'exif', labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.exif', value: `${result.exif.length} B`, chunkType: 'eXIf' })
  }
  if (result.time) {
    rows.push({
      id: 'time',
      labelKey: 'panel.canvasforge.builtin.properties.pngMetadata.time',
      value: `${result.time.year}-${String(result.time.month).padStart(2, '0')}-${String(result.time.day).padStart(2, '0')} ${String(result.time.hour).padStart(2, '0')}:${String(result.time.minute).padStart(2, '0')}:${String(result.time.second).padStart(2, '0')}`,
      chunkType: 'tIME',
    })
  }
  return {
    crcValid: result.crcValid,
    bitDepth: result.bitDepth,
    colorType: result.colorType,
    colorTypeName: result.colorTypeName,
    highBitDepth,
    rows,
    textRows,
    unknownChunks: result.unknownChunks.map((chunk) => chunk.type),
    chunkCrcRows: result.chunks.map((chunk) => ({ type: chunk.type, valid: chunk.valid })),
  }
}

export function pngMetadataErrorCode(result: PngMetadataResult): string | undefined {
  return result.ok ? undefined : result.error.code
}

/**
 * 迟到结果守卫：每次请求 begin() 返回 token；只有最新 token 的结果允许落地。
 * 切图层/资产/场景时 begin 新 token ⇒ 旧请求 resolve 后 isCurrent=false。
 */
export class PngMetadataRequestGuard {
  private sequence = 0

  begin(): number {
    this.sequence += 1
    return this.sequence
  }

  isCurrent(token: number): boolean {
    return token === this.sequence
  }

  invalidate(): void {
    this.sequence += 1
  }
}
