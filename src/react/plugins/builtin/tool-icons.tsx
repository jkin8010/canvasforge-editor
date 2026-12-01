/**
 * 内置工具图标（内联 SVG）。
 *
 * ## 为什么不用 `react-icons`
 *
 * `react-icons` 的 `lu` 子集只用到 4 个图标，但该包以**整包**发布：
 * 安装后会带上 gi/pi/si/tb/ri 等几十套图标集，实测 **85MB**——
 * 占本包依赖体积的一半以上，而使用方只需要这 4 个。
 *
 * 图形取自 Lucide（ISC 许可），路径与原图标一致，行为不变。
 */
import type { ReactNode } from 'react'

function Svg({ children }: { readonly children: ReactNode }): React.ReactNode {
  return (
    <svg
      aria-hidden="true"
      className="canvasforge-tool-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

/** 裁剪。 */
export function CropIcon(): React.ReactNode {
  return (
    <Svg>
      <path d="M6 2v14a2 2 0 0 0 2 2h14" />
      <path d="M18 22V8a2 2 0 0 0-2-2H2" />
    </Svg>
  )
}

/** 吸管。 */
export function PipetteIcon(): React.ReactNode {
  return (
    <Svg>
      <path d="m2 22 1-1h3l9-9" />
      <path d="M3 21v-3l9-9" />
      <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
    </Svg>
  )
}

/** 套索。 */
export function LassoIcon(): React.ReactNode {
  return (
    <Svg>
      <path d="M7 22a5 5 0 0 1-2-4" />
      <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
      <path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
    </Svg>
  )
}

/** 画笔。 */
export function PaintbrushIcon(): React.ReactNode {
  return (
    <Svg>
      <path d="m14.622 17.897-10.68-2.913" />
      <path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z" />
      <path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15" />
    </Svg>
  )
}