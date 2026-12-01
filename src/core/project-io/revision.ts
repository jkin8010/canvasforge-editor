/**
 * `document.json.metadata.revision` 的写入/递增语义（Q20 冻结）。
 *
 * ## 为什么需要这个模块
 *
 * `.canvasforge` v1 RFC 的 Q20 指出：事务层**读取** `metadata.revision`（乐观并发、preview 绑定），
 * 但**没有任何地方递增它**。这导致：
 *
 * - `manifest.previewSourceRevision` 永远拿不到可信值（保存时只能发 `PREVIEW_REVISION_MISSING` 警告）；
 * - `ProposedPatch` 的 stale 判定（`baseRevision` 比较）形同虚设 —— revision 恒为 0/缺失，
 *   所有旧 patch 都会被判为"仍然新鲜"；
 * - 回读时无法断言"这份 preview 与这份 document 是同一版本"。
 *
 * ## 冻结的语义（采纳 RFC Q20 的提案）
 *
 * 1. **基数**：每次成功提交时写一个**单调递增的非负安全整数**（`0, 1, 2, ...`）。
 * 2. **首次初始化**：文档缺失该字段（旧文档 / 新建文档）时，首次保存写入 `0`，
 *    视为"该文档的第一版"，**不伪造历史版本号**。
 * 3. **递增时机**：只在**内容真正变化**时递增。内容未变的保存（例如只点了"另存为"
 *    但文档本身没改）不推进 revision，避免把"重新打包"误当成一次编辑。
 * 4. **preview 绑定**：`manifest.previewSourceRevision` 必须等于本次保存写入的
 *    `document.metadata.revision`，二者使用**同一快照值**。
 * 5. **非法值**：已有字段但不是安全非负整数时**拒绝递增**（fail closed），
 *    返回明确错误而不是静默修正 —— 静默修正会掩盖上游数据损坏。
 *
 * 本模块只做**纯计算**，不读写文档、不做 I/O，便于逐条断言。
 */

import type { EditorDocument } from '../document/types.js'

/** revision 允许的最大值（JS 安全整数上界）。 */
export const MAX_DOCUMENT_REVISION = Number.MAX_SAFE_INTEGER

export type RevisionDecision =
  /** 需要写入的新 revision。`initialized` 表示这是缺失字段的首次初始化。 */
  | { readonly ok: true; readonly revision: number; readonly initialized: boolean }
  /** revision 非法（字段存在但不是安全非负整数）。 */
  | { readonly ok: false; readonly code: 'INVALID_REVISION'; readonly message: string }

/** 读取文档当前的 revision（可能是 `undefined`）。 */
export function readDocumentRevision(document: EditorDocument): number | undefined {
  const value = (document.metadata as { revision?: unknown }).revision
  return typeof value === 'number' ? value : undefined
}

/**
 * 计算下一次保存应写入的 revision。
 *
 * @param document 待保存的文档（其 `metadata.revision` 是**上一次**保存写入的值）。
 * @param options.contentChanged
 *   `true`（默认）表示这份文档相对上次保存有内容变化，需要递增。
 *   调用方在"内容完全没变"的保存场景传 `false`，此时返回当前 revision（不推进）。
 *
 * 返回值语义：
 * - 字段缺失 → 写入 `0`，`initialized: true`；
 * - 字段合法且内容变化 → 写入 `current + 1`；
 * - 字段合法且内容未变 → 写入 `current`（不推进）；
 * - 字段非法 → `ok: false`（fail closed）。
 */
export function nextDocumentRevision(
  document: EditorDocument,
  options: { readonly contentChanged?: boolean } = {},
): RevisionDecision {
  const contentChanged = options.contentChanged ?? true
  const current = (document.metadata as { revision?: unknown }).revision

  // 字段缺失（旧文档 / 新建文档）：首次保存初始化为 0，不伪造历史。
  if (current === undefined) {
    return { ok: true, revision: 0, initialized: true }
  }

  if (typeof current !== 'number' || !Number.isInteger(current) || current < 0 || current > MAX_DOCUMENT_REVISION) {
    return {
      ok: false,
      code: 'INVALID_REVISION',
      message: `document.metadata.revision must be a non-negative safe integer, got ${String(current)}`,
    }
  }

  // 已到上界：不再递增（继续加会失去精度），但保持可保存。
  if (!contentChanged || current >= MAX_DOCUMENT_REVISION) {
    return { ok: true, revision: current, initialized: false }
  }

  return { ok: true, revision: current + 1, initialized: false }
}

/**
 * 生成带 Q20 revision 的 `document.json` 载荷。
 *
 * 这是保存路径的**唯一入口**：`document.metadata.revision` 与调用方用于
 * `manifest.previewSourceRevision` 的值必须来自同一次调用，保证"文档与预览同快照"。
 */
export type RevisionedDocumentJson =
  | { readonly ok: true; readonly document: Record<string, unknown>; readonly revision: number }
  | { readonly ok: false; readonly code: 'INVALID_REVISION'; readonly message: string }

export function createRevisionedDocumentJson(
  document: EditorDocument,
  documentSchemaVersion: number,
  options: { readonly contentChanged?: boolean } = {},
): RevisionedDocumentJson {
  const decision = nextDocumentRevision(document, options)
  if (!decision.ok) return decision

  const json = {
    ...document,
    metadata: { ...document.metadata, revision: decision.revision },
    documentSchemaVersion,
  } as Record<string, unknown>

  return { ok: true, document: json, revision: decision.revision }
}