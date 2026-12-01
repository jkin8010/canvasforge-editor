import type { ChangeEvent, ComponentType } from 'react'

import type { ToolIconProps, ToolPresentationDefinition, ReactEditorPlugin } from '../types.js'
import type { DocumentPatch } from '../../../engine/types.js'
import type { EditorDocument } from '../../../core/index.js'
import { useEditor } from '../../editor/editor-context.js'
import { useI18n } from '../../../i18n/index.js'

function ImageIcon({ active, disabled }: ToolIconProps): React.ReactNode {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true" data-active={active} data-disabled={disabled}>
      <rect x="3" y="3" width="14" height="14" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="7" cy="7" r="1.2" fill="currentColor" />
      <path d="M4.5 15l4-4 2.5 2.5 1.5-1.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function makeImagePatches(
  document: EditorDocument,
  data: string,
  mimeType: string,
  width: number,
  height: number,
  name: string,
): { id: string; patches: DocumentPatch[] } {
  const suffix = Date.now()
  const id = `image-${suffix}`
  const assetId = `asset-${id}`
  const fitScale = Math.min(
    (document.canvas.width * 0.4) / Math.max(1, width),
    (document.canvas.height * 0.4) / Math.max(1, height),
  )
  const layerWidth = width * fitScale
  const layerHeight = height * fitScale
  return {
    id,
    patches: [
      {
        op: 'add',
        path: ['assets', assetId],
        value: {
          id: assetId,
          kind: 'image',
          mimeType,
          source: { kind: 'data', data },
          width,
          height,
        },
      },
      {
        op: 'add',
        path: ['layers', id],
        value: {
          id,
          type: 'image',
          name,
          parentId: null,
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'source-over',
          size: { width: layerWidth, height: layerHeight },
          transform: {
            x: (document.canvas.width - layerWidth) / 2,
            y: (document.canvas.height - layerHeight) / 2,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            skewX: 0,
            skewY: 0,
            flipX: false,
            flipY: false,
            pivot: { x: 0.5, y: 0.5 },
          },
          assetId,
        },
      },
      {
        op: 'replace',
        path: ['rootLayerIds'],
        value: [...document.rootLayerIds, id],
      },
    ],
  }
}

function ImageOptions(_: { toolId: string }): React.ReactNode {
  const { t } = useI18n()
  const editor = useEditor()

  const onFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const data = await readDataUrl(file)
    const dimensions = await readImageDimensions(data)
    const result = makeImagePatches(editor.document, data, file.type || 'image/*', dimensions.width, dimensions.height, file.name)
    await editor.applyPatches(result.patches, 'Add image')
    editor.setSelection([result.id])
  }

  return (
    <label className="canvasforge-image-add">
      {t('tool.canvasforge.builtin.image-tool.add')}
      <input type="file" accept="image/*" onChange={(event) => { void onFile(event) }} />
    </label>
  )
}

export const imageToolPresentation: ToolPresentationDefinition = {
  toolId: 'canvasforge.builtin.image',
  label: 'Image',
  labelKey: 'tool.canvasforge.builtin.image-tool.label',
  icon: ImageIcon as ComponentType<ToolIconProps>,
  order: 5,
  optionsComponent: ImageOptions as ComponentType<{ toolId: string }>,
}

export const IMAGE_TOOL_PLUGIN_ID = 'canvasforge.builtin.image-tool'

export function createImageToolPlugin(): ReactEditorPlugin {
  return {
    id: IMAGE_TOOL_PLUGIN_ID,
    version: '1.0.0',
    setup(context) {
      return context.registerToolPresentation(imageToolPresentation)
    },
  }
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read image file'))
    reader.readAsDataURL(file)
  })
}

function readImageDimensions(data: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 })
    image.onerror = () => reject(new Error('Unable to decode image file'))
    image.src = data
  })
}
