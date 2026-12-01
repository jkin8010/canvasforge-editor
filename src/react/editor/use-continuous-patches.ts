import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { DocumentPatch } from '../../engine/types.js'
import { useEditor } from './editor-context.js'

/** Live-project a stream of control updates as one undoable interaction. */
export function useContinuousPatches(): {
  apply(patches: readonly DocumentPatch[], label: string): void
  commit(): void
} {
  const editor = useEditor()
  const active = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const frame = useRef<number | null>(null)
  const pendingPatches = useRef<DocumentPatch[]>([])

  const cancelFrame = (): void => {
    if (frame.current === null) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame.current)
    else clearTimeout(frame.current)
    frame.current = null
  }

  const flushPending = useCallback(() => {
    cancelFrame()
    if (pendingPatches.current.length === 0) return
    const patches = pendingPatches.current
    pendingPatches.current = []
    void editor.appendInteractionPatches(patches)
  }, [editor.appendInteractionPatches])

  const commit = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    flushPending()
    if (!active.current) return
    active.current = false
    void editor.commitInteraction()
  }, [editor.commitInteraction, flushPending])

  const apply = useCallback((patches: readonly DocumentPatch[], label: string) => {
    if (!active.current) {
      if (editor.beginInteraction(label) === undefined) {
        void editor.applyPatches(patches, label)
        return
      }
      active.current = true
    }
    // A control can emit many absolute values during one pointer frame. Keep
    // only the newest value per property and project one batch per animation
    // frame, outside the input component, so controls remain responsive.
    for (const patch of patches) {
      const path = JSON.stringify(patch.path)
      const existingIndex = pendingPatches.current.findIndex((pending) => JSON.stringify(pending.path) === path)
      if (existingIndex < 0) pendingPatches.current.push(patch)
      else pendingPatches.current[existingIndex] = patch
    }
    if (frame.current === null) {
      const flush = (): void => {
        frame.current = null
        flushPending()
      }
      frame.current = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(flush)
        : setTimeout(flush, 16) as unknown as number
    }
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(commit, 400)
  }, [commit, editor.applyPatches, editor.beginInteraction, flushPending])

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
    flushPending()
    if (active.current) void editor.commitInteraction()
  }, [editor.commitInteraction, flushPending])

  return useMemo(() => ({ apply, commit }), [apply, commit])
}
