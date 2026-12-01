import type { MarqueeShape } from './selection-marquee.js'

/**
 * 选区边沿的**动态虚线框**（PS 风格 marching ants）。
 *
 * FIX8（产品决策）：
 * - 选区只用**边沿虚线**表示，不再填充蓝色色块；
 * - 形状感知：矩形选区画矩形虚线，椭圆选区画**椭圆虚线**（同一份动画）；
 * - 用 SVG `stroke-dasharray` + `stroke-dashoffset` 动画实现，纯 CSS 驱动，无逐帧 JS。
 */
export function SelectionAnts({
  rect,
  shape,
  paths,
  region = 'selection-ants',
  documentRect,
}: {
  /** 屏幕坐标（CSS px，相对视口左上角）。 */
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly shape: MarqueeShape
  /**
   * 真实覆盖度轮廓（viewBox 坐标，SVG path）。提供时按轮廓绘制，
   * 布尔运算（添加/减去/相交）后的不规则选区也能正确显示；否则退化为矩形/椭圆。
   */
  readonly paths?: readonly string[]
  readonly region?: string
  /** 文档坐标矩形，供测试/诊断读取（不影响绘制）。 */
  readonly documentRect?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}): React.ReactNode {
  const width = Math.max(1, rect.width)
  const height = Math.max(1, rect.height)
  const stroke = 1.5
  return (
    <svg
      className="canvasforge-selection-ants"
      data-canvasforge-region={region}
      data-selection-ants-shape={shape}
      data-selection-bounds-document-rect={documentRect ? `${documentRect.x},${documentRect.y},${documentRect.width},${documentRect.height}` : undefined}
      aria-hidden="true"
      style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${width}px`, height: `${height}px` }}
      viewBox={`0 0 ${width} ${height}`}
    >
      {paths && paths.length > 0 ? (
        paths.map((d, index) => (
          <path key={index} className="canvasforge-selection-ants-line" d={d} vectorEffect="non-scaling-stroke" />
        ))
      ) : shape === 'ellipse' ? (
        <ellipse
          className="canvasforge-selection-ants-line"
          cx={width / 2}
          cy={height / 2}
          rx={Math.max(0.5, width / 2 - stroke / 2)}
          ry={Math.max(0.5, height / 2 - stroke / 2)}
        />
      ) : (
        <rect
          className="canvasforge-selection-ants-line"
          x={stroke / 2}
          y={stroke / 2}
          width={Math.max(1, width - stroke)}
          height={Math.max(1, height - stroke)}
        />
      )}
    </svg>
  )
}
