import { useEffect, useRef, useState, type ComponentType } from 'react'
import { createPortal } from 'react-dom'
import ChromeColorPicker, { ChromeInputType } from '@uiw/react-color-chrome'

import { NumberInput } from './number-input.js'

interface ColorResult {
  hex: string
  hexa: string
}

const ChromePicker = ChromeColorPicker as unknown as ComponentType<{
  inputType?: ChromeInputType
  color?: string
  showEditableInput?: boolean
  showColorPreview?: boolean
  showAlpha?: boolean
  showHue?: boolean
  showTriangle?: boolean
  onChange?(color: ColorResult): void
}>

interface ColorPickerWithAlphaProps {
  id: string
  label: string
  value: string
  alpha: number
  transparent?: boolean
  onChange(value: string): void
  onCommit?(): void
  onAlphaChange(value: number): void
  open?: boolean
  onOpenChange?(open: boolean): void
}

function normalizeHex(value: string): string {
  const normalized = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`
  return /^#[\da-f]{6,8}$/i.test(normalized) ? normalized.slice(0, 7) : '#000000'
}

function toHexa(value: string, alpha: number): string {
  const hex = normalizeHex(value).slice(1)
  const alphaHex = Math.round(Math.max(0, Math.min(100, alpha)) * 255 / 100)
    .toString(16)
    .padStart(2, '0')
  return `#${hex}${alphaHex}`
}

/**
 * Shared color interaction: compact trigger, Chrome picker popover,
 * editable HEXA input and a separate alpha number control.
 */
export function ColorPickerWithAlpha({
  id,
  label,
  value,
  alpha,
  transparent = false,
  onChange,
  onCommit,
  onAlphaChange,
  open: controlledOpen,
  onOpenChange,
}: ColorPickerWithAlphaProps): React.ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const onChangeRef = useRef(onChange)
  const onCommitRef = useRef(onCommit)
  const pointerInteractingRef = useRef(false)
  const ignoreNextClickRef = useRef(false)
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const [draft, setDraft] = useState(() => normalizeHex(value))
  const [popoverPosition, setPopoverPosition] = useState({ top: 0, right: 0 })
  onChangeRef.current = onChange
  onCommitRef.current = onCommit

  const setOpen = (next: boolean): void => {
    setInternalOpen(next)
    onOpenChange?.(next)
  }

  useEffect(() => {
    if (!open) setDraft(normalizeHex(value))
  }, [open, value])

  useEffect(() => {
    if (!open) return
    const updatePosition = (): void => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (rect) {
        setPopoverPosition({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) })
      }
    }
    const handleDocumentClick = (event: MouseEvent): void => {
      if (ignoreNextClickRef.current) {
        ignoreNextClickRef.current = false
        return
      }
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        onCommitRef.current?.()
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCommitRef.current?.()
        setOpen(false)
      }
    }
    const handlePointerUp = (): void => {
      const completedPickerGesture = pointerInteractingRef.current
      pointerInteractingRef.current = false
      onCommitRef.current?.()
      if (completedPickerGesture) {
        // A picker update can replace the edited scene during pointerup;
        // ignore the resulting synthetic click if it is retargeted underneath.
        ignoreNextClickRef.current = true
        window.setTimeout(() => { ignoreNextClickRef.current = false }, 100)
      }
    }
    // Close on a completed outside click, not pointerdown: pointerdown closes
    // the picker while the user is still dragging its hue/saturation controls.
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerup', handlePointerUp)
    document.addEventListener('pointercancel', handlePointerUp)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    updatePosition()
    return () => {
      document.removeEventListener('click', handleDocumentClick)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerup', handlePointerUp)
      document.removeEventListener('pointercancel', handlePointerUp)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  const openPicker = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) {
      setPopoverPosition({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) })
    }
    setOpen(!open)
  }

  const color = transparent ? '#000000' : normalizeHex(value)
  const pickerValue = `${draft}${Math.round(Math.max(0, Math.min(100, alpha)) * 255 / 100).toString(16).padStart(2, '0')}`

  return (
    <div className="canvasforge-color-control canvasforge-color-picker" ref={rootRef}>
      <input
        id={id}
        className="canvasforge-color-native-input"
        type="color"
        value={color}
        aria-label={label}
        onChange={(event) => { onChange(toHexa(event.target.value, alpha === 0 ? 100 : alpha)); onCommitRef.current?.() }}
      />
      <button
        type="button"
        className="canvasforge-color-trigger"
        ref={triggerRef}
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-popover`}
        onClick={openPicker}
      >
        <span
          className="canvasforge-color-trigger-swatch"
          data-transparent={transparent || undefined}
          style={transparent ? undefined : { backgroundColor: color }}
        />
        <span className="canvasforge-color-trigger-value">{transparent ? 'TRANSPARENT' : color.toUpperCase()}</span>
      </button>
      <NumberInput
        className="canvasforge-color-alpha-number"
        aria-label={`${label} alpha`}
        min={0}
        max={100}
        step={1}
        value={alpha}
        onChange={onAlphaChange}
        onCommit={onCommit}
      />
      <span className="canvasforge-color-alpha-unit">%</span>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          id={`${id}-popover`}
          ref={popoverRef}
          className="canvasforge-color-popover"
          role="dialog"
          aria-label={`${label} picker`}
          style={{ top: popoverPosition.top, right: popoverPosition.right }}
          onPointerDown={() => { pointerInteractingRef.current = true }}
          onMouseDown={() => { pointerInteractingRef.current = true }}
        >
          <ChromePicker
            inputType={ChromeInputType.HEXA}
            color={pickerValue}
            showEditableInput
            showColorPreview
            showAlpha
            showHue
            showTriangle={false}
            onChange={(next: ColorResult) => {
              const nextHex = normalizeHex(next.hex)
              // Chrome picker returns the current alpha in `hexa`; using the
              // stale prop alpha here would overwrite slider changes.
              const nextColor = next.hexa || toHexa(nextHex, alpha)
              // Keep the picker itself fully responsive and report every
              // sample. The editor's continuous-patch layer batches expensive
              // document projection outside this input component.
              setDraft(nextHex)
              onChangeRef.current(nextColor)
            }}
          />
        </div>,
        document.body,
      )}
    </div>
  )
}
