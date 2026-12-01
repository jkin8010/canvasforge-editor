import { useId } from 'react'

/**
 * 开关。
 *
 * 与复选框的区别不在外观而在语义：复选框是"选中/复选"，开关是"开/关某个状态"。
 * 蒙版启停、反相、烘焙这类都是即时生效的状态位，用开关更贴近用户的心理模型，
 * 而且开关的当前状态一眼可见，不需要去读勾选与否。
 *
 * 保留原生 input（role=switch），键盘、读屏与表单语义都直接可用。
 */
export interface SwitchProps {
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  readonly disabled?: boolean
  /** 无障碍名。开关本身没有文字，必须有名字。 */
  readonly label: string
  readonly testId?: string
  readonly dataAttribute?: string
}

export function Switch({ checked, onChange, disabled, label, testId, dataAttribute }: SwitchProps): React.ReactNode {
  const id = useId()
  return (
    <span className="canvasforge-switch">
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        {...(dataAttribute ? { [dataAttribute]: '' } : {})}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label htmlFor={id} aria-hidden="true" />
    </span>
  )
}
