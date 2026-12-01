import type { EditorDocument } from '../../core/index.js'

/**
 * 画布在服务端的存储封装。
 *
 * 后端历史上存的是 Fabric 画布 JSON，现在写入编辑器自己的文档，靠 `format` + `version`
 * 区分新旧：没有 `format` 的就是旧数据，由宿主走 `importLegacyDocument` 迁移。
 *
 * 这个协议必须和文档结构一起演进，所以定义在编辑器里；宿主只负责存取字节，
 * 不要各自判断"什么算新版画布"。
 */

export const CANVAS_PAYLOAD_FORMAT = 'canvasforge-editor-document'
export const CANVAS_PAYLOAD_VERSION = 1

export interface CanvasPayload {
  readonly format: typeof CANVAS_PAYLOAD_FORMAT
  readonly version: number
  readonly document: EditorDocument
}

/** 把文档包成可存的画布数据。 */
export function serializeCanvasPayload(document: EditorDocument): CanvasPayload {
  return { format: CANVAS_PAYLOAD_FORMAT, version: CANVAS_PAYLOAD_VERSION, document }
}

/** 判断取回的数据是否已经是新版画布封装。 */
export function isCanvasPayload(value: unknown): value is CanvasPayload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.format === CANVAS_PAYLOAD_FORMAT
    && typeof record.version === 'number'
    && record.document !== undefined
}

/**
 * 取出文档；不是新版封装时返回 undefined。
 *
 * 返回 undefined 而不是抛错：旧数据是**正常情况**，调用方据此转入 legacy 迁移。
 */
export function parseCanvasPayload(value: unknown): EditorDocument | undefined {
  return isCanvasPayload(value) ? value.document : undefined
}
