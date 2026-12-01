import { useCallback, useEffect, useRef, useState } from 'react'

import type { EditorDiagnostic } from '../types.js'
import type { EditorEngine, EngineFactory } from '../../engine/index.js'
import type { EditorDocument } from '../../core/index.js'
import { EditorSessionContext } from './editor-session-context.js'
import type {
  EditorSessionProviderProps,
  EditorSessionStatus,
  EditorSessionValue,
} from './types.js'

export function EditorSessionProvider({
  engineFactory,
  document,
  onDiagnostic,
  children,
}: EditorSessionProviderProps): React.ReactNode {
  const [mountElement, setMountElement] = useState<HTMLElement | null>(null)
  const [status, setStatus] = useState<EditorSessionStatus>({ state: 'idle' })
  const [retryGeneration, setRetryGeneration] = useState(0)

  const diagnosticRef = useRef(onDiagnostic)
  diagnosticRef.current = onDiagnostic

  const documentRef = useRef(document)
  documentRef.current = document

  const appliedDocumentRef = useRef<EditorDocument | null>(null)

  const reportDiagnostic = useCallback((diagnostic: EditorDiagnostic) => {
    diagnosticRef.current?.(diagnostic)
  }, [])

  const retry = useCallback(() => {
    setRetryGeneration((gen) => gen + 1)
  }, [])

  // Engine creation, mount, and initial document application.
  // Re-runs only when factory identity, mount element, or retry generation changes.
  useEffect(() => {
    if (!mountElement) {
      setStatus({ state: 'idle' })
      return
    }

    let stale = false
    let engine: EditorEngine | undefined

    setStatus({ state: 'mounting' })
    appliedDocumentRef.current = null

    Promise.resolve()
      .then(() => {
        if (stale) return null
        engine = engineFactory.create()
        return engine.mount(mountElement).then(() => engine)
      })
      .then((mountedEngine) => {
        if (stale || !mountedEngine) return
        return mountedEngine.setDocument(documentRef.current)
      })
      .then(() => {
        if (stale || !engine) return
        appliedDocumentRef.current = documentRef.current
        setStatus({ state: 'ready', engine })
      })
      .catch((error) => {
        if (stale) return
        reportDiagnostic({
          category: 'engine',
          code: 'engine-session-failed',
          message: 'Editor engine session failed',
          cause: error,
        })
        setStatus({ state: 'error', error })
      })

    return () => {
      stale = true
      const current = engine
      if (current) {
        Promise.resolve(current.unmount()).catch(() => {})
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineFactory, mountElement, retryGeneration])

  // Document prop update: call setDocument without recreating engine.
  // Skips the initial document (already applied during mount).
  useEffect(() => {
    if (status.state !== 'ready') return
    if (appliedDocumentRef.current === document) return

    appliedDocumentRef.current = document
    let stale = false

    Promise.resolve(status.engine.setDocument(document)).catch((error) => {
      if (stale) return
      reportDiagnostic({
        category: 'engine',
        code: 'engine-session-failed',
        message: 'Editor engine session failed',
        cause: error,
      })
      setStatus({ state: 'error', error })
    })

    return () => {
      stale = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, status])

  const value: EditorSessionValue = {
    status,
    setMountElement,
    retry,
  }

  return (
    <EditorSessionContext.Provider value={value}>
      {children}
    </EditorSessionContext.Provider>
  )
}
