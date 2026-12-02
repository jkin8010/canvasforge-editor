/**
 * 16 位 PNG 解码结果的**类型载体**。
 *
 * 放在 core 里而不是 processor 里：core 的降位深实现（`downconvert.ts`）需要这个形状，
 * 而 core 是最低层，不得反向依赖 processor（否则 processor ↔ core 形成类型级环）。
 * 真正的解码实现在 `src/processor/png16.ts`，它从本文件导入并再导出该类型。
 */

export interface Png16Image {
  readonly width: number
  readonly height: number
  readonly channels: 3 | 4
  readonly bitDepth: 16
  /** 逐行、逐像素、逐通道线性排列的样本。 */
  readonly samples: Uint16Array
}
