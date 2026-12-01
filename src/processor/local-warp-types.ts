/**
 * 局部网格变形（Local Warp）的 Processor 输入契约（WARP-02 接线）。
 *
 * 这里刻意**不重复** WARP-01 的 `LocalWarpDefinition`：Processor 只需要渲染所需的
 * 几何子集（行列数 + 源/当前坐标），身份与 revision 字段留在 Core 契约里由调用方校验。
 * 这样 Rust 侧与 TS 侧的 ABI 都不会因为 WARP-01 新增字段而被动漂移。
 */

import type { ProcessorSource } from '../processor/types.js'

/** 单个网格控制点：源坐标 + 当前（拖拽后）坐标，均为源资产像素坐标。 */
export interface LocalWarpProcessorPoint {
  readonly column: number
  readonly row: number
  readonly sourceX: number
  readonly sourceY: number
  readonly currentX: number
  readonly currentY: number
}

/** 规则网格几何（与 Rust `local_warp::WarpGrid` 的 JSON 字段一一对应）。 */
export interface LocalWarpProcessorGrid {
  readonly columns: number
  readonly rows: number
  readonly points: readonly LocalWarpProcessorPoint[]
}

export interface LocalWarpInput {
  readonly source: ProcessorSource
  /**
   * 限定影响范围的 Selection/Mask（灰度或 alpha）。
   *
   * 缺省表示整张图受网格影响；给出时**覆盖率 0 的像素必须逐字节保持不变**
   * （这是 WARP 的核心语义，Rust 侧已按此实现并有逐字节测试）。
   */
  readonly mask?: ProcessorSource
  readonly grid: LocalWarpProcessorGrid
  /** 边界模式；第一版只有 `clamp`。 */
  readonly boundaryMode?: 'clamp'
}

/**
 * Rust 侧报告的能力描述（`local_warp_capabilities` 的 JSON）。
 *
 * 命名带 `Rust` 前缀以区别于 WARP-01 的 `LocalWarpCapabilities`（那是 Core 契约里
 * 声明"本次变形用到了哪些能力标识"的类型），两者语义不同，不可混用。
 */
export interface RustLocalWarpCapabilities {
  readonly algorithm: string
  readonly algorithmVersion: number
  readonly protocolVersion: number
  readonly maxColumns: number
  readonly maxRows: number
  readonly maxDimension: number
  readonly boundaryModes: readonly string[]
  readonly errorCodes: readonly string[]
}