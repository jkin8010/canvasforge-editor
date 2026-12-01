import type { ToolIconProps } from '../plugins/types.js'

export function PointerIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      data-active={active}
      data-disabled={disabled}
    >
      <path
        d="M4 3 L4 15 L7.5 12 L9.5 16.5 L11.5 15.5 L9.5 11 L14 11 Z"
        fill="currentColor"
      />
    </svg>
  )
}

export function CollapseIcon(): React.ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M3 3 L9 6 L3 9 Z" fill="currentColor" />
    </svg>
  )
}

export function ExpandIcon(): React.ReactNode {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M9 3 L3 6 L9 9 Z" fill="currentColor" />
    </svg>
  )
}
