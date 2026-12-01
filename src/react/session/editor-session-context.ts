import { createContext, useContext } from 'react'

import type { EditorSessionValue } from './types.js'

export const EditorSessionContext = createContext<EditorSessionValue | null>(
  null,
)

export function useEditorSession(): EditorSessionValue {
  const value = useContext(EditorSessionContext)
  if (value === null) {
    throw new Error(
      'useEditorSession must be used within an EditorSessionProvider',
    )
  }
  return value
}
