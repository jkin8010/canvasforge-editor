import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'

import { enUS, useI18nOptional } from '../../i18n/index.js'

interface NumberInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'prefix'> {
  value: number
  onChange(value: number): void
  onCommit?(): void
  prefix?: ReactNode
  min?: number
  max?: number
  step?: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function roundToStep(value: number, step: number): number {
  const precision = Math.max(0, (step.toString().split('.')[1] ?? '').length)
  return Number((Math.round(value / step) * step).toFixed(precision + 2))
}

/** Number control adapted from the host application's NumberInput interaction model. */
export function NumberInput({
  value,
  onChange,
  onCommit,
  prefix,
  min = -Infinity,
  max = Infinity,
  step = 1,
  className = '',
  disabled = false,
  ...props
}: NumberInputProps): React.ReactNode {
  // 数值控件也可能被**不加 Provider** 直接挂载（例如取色器的独立单测），此时退回基础语言包的
  // 值而不是散落字面量（与 `editor-provider` 的 useI18nOptional 兜底同一思路）。
  const i18n = useI18nOptional()
  const increaseLabel = i18n ? i18n.t('editor.numberInput.increase') : enUS.editor.numberInput.increase
  const decreaseLabel = i18n ? i18n.t('editor.numberInput.decrease') : enUS.editor.numberInput.decrease
  const [inputValue, setInputValue] = useState(value)
  const valueRef = useRef(value)
  const draggingRef = useRef(false)
  const dragStartYRef = useRef(0)
  const dragStartValueRef = useRef(value)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const onChangeRef = useRef(onChange)
  const onCommitRef = useRef(onCommit)
  const minRef = useRef(min)
  const maxRef = useRef(max)
  const stepRef = useRef(step)

  useEffect(() => {
    valueRef.current = value
    setInputValue(value)
  }, [value])

  useEffect(() => {
    onChangeRef.current = onChange
    onCommitRef.current = onCommit
    minRef.current = min
    maxRef.current = max
    stepRef.current = step
  }, [max, min, onChange, onCommit, step])

  const commit = (next: number, notify = true): void => {
    if (!Number.isFinite(next)) return
    const normalized = roundToStep(clamp(next, minRef.current, maxRef.current), stepRef.current)
    setInputValue(normalized)
    valueRef.current = normalized
    if (notify) onChangeRef.current(normalized)
  }

  useEffect(() => {
    return () => cleanupDragRef.current?.()
  }, [])

  const startDrag = (event: React.MouseEvent<HTMLElement>): void => {
    if (disabled) return
    event.preventDefault()
    draggingRef.current = true
    dragStartYRef.current = event.clientY
    dragStartValueRef.current = valueRef.current
    document.body.style.cursor = 'ns-resize'

    const onMove = (moveEvent: MouseEvent): void => {
      const delta = dragStartYRef.current - moveEvent.clientY
      commit(dragStartValueRef.current + delta * stepRef.current)
    }
    const onUp = (): void => {
      draggingRef.current = false
      document.body.style.cursor = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      cleanupDragRef.current = null
      onCommitRef.current?.()
    }
    cleanupDragRef.current = onUp
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const next = Number(event.currentTarget.value)
    if (Number.isFinite(next)) commit(next)
  }

  const commitInput = (): void => {
    // Input changes are already projected live. On blur/Enter, only send a
    // final value if the text field contains an uncommitted draft; duplicate
    // patches here can race the following Undo/Redo toolbar action.
    if (inputValue !== valueRef.current) commit(inputValue)
    onCommitRef.current?.()
  }
  const increment = (): void => { commit(valueRef.current + stepRef.current); onCommitRef.current?.() }
  const decrement = (): void => { commit(valueRef.current - stepRef.current); onCommitRef.current?.() }

  return (
    <div className={`canvasforge-number-input ${disabled ? 'canvasforge-number-input-disabled' : ''} ${className}`.trim()}>
      {prefix && <span className="canvasforge-number-input-prefix">{prefix}</span>}
      <input
        {...props}
        type="text"
        inputMode="decimal"
        value={inputValue}
        disabled={disabled}
        onChange={handleInputChange}
        onBlur={commitInput}
        onKeyDown={(event) => { if (event.key === 'Enter') commitInput() }}
      />
      <div className="canvasforge-number-input-drag-handle" onMouseDown={startDrag}>
        <button type="button" aria-label={increaseLabel} onClick={increment} disabled={disabled}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg>
        </button>
        <button type="button" aria-label={decreaseLabel} onClick={decrement} disabled={disabled}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </div>
    </div>
  )
}
