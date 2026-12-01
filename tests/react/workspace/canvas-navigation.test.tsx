import { describe, expect, it } from 'vitest'

import {
  documentToScreen,
  fitDocument,
  screenToDocument,
  zoomAtPoint,
} from '../../../src/react/workspace/canvas-navigation.js'

describe('canvas navigation', () => {
  it('round-trips document and screen coordinates', () => {
    const viewport = { zoom: 2, pan: { x: 30, y: 40 } }
    const point = { x: 100, y: 50 }
    expect(screenToDocument(viewport, documentToScreen(viewport, point))).toEqual(point)
  })

  it('keeps the zoom anchor stable', () => {
    const viewport = { zoom: 1, pan: { x: 0, y: 0 } }
    const next = zoomAtPoint(viewport, { x: 50, y: 40 }, 2)
    expect(documentToScreen(next, { x: 50, y: 40 })).toEqual({ x: 50, y: 40 })
  })

  it('fits a document inside a viewport with a bounded zoom', () => {
    expect(fitDocument({ width: 1000, height: 500 }, { width: 500, height: 500 }, 0)).toEqual({
      zoom: 0.5,
      pan: { x: 0, y: 125 },
    })
  })

  it('fits inside the content area after reserving ruler gutters', () => {
    expect(fitDocument(
      { width: 1000, height: 500 },
      { width: 500, height: 500 },
      0,
      { left: 28, top: 16 },
    )).toEqual({
      zoom: 0.472,
      pan: { x: 28, y: 140 },
    })
  })
})
