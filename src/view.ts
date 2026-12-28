// What the flat map and the 3D view share. No Three.js here: the flat map loads this file
import { fitCamera } from './camera.ts'
import type { Box, Point } from './curve.ts'
import { HOUSE, KEEP_FREE } from './map-file.ts'

export type Middle = { at: Point; metres: number } // the place in the middle of the picture, and how many metres its height shows there

export type ViewControls = {
  zoom: (factor: number) => void
  fit: () => void
  goTo: (id: string) => void // also selects it
  middle: () => Middle
  show: (middle: Middle) => void
  isPressed: () => boolean // a mouse button holds a thing or a stroke
  space: (down: boolean) => void
}

export const HIT = 8 // pixels around a point
export const SLOP = 3 // pixels a press may move and still be a click

export const GARAGE: Box = {
  minX: Math.min(HOUSE.minX, KEEP_FREE.minX),
  maxX: Math.max(HOUSE.maxX, KEEP_FREE.maxX),
  minZ: Math.min(HOUSE.minZ, KEEP_FREE.minZ),
  maxZ: Math.max(HOUSE.maxZ, KEEP_FREE.maxZ),
}

/** The middle that shows the whole box in a picture of this size, with `margin` pixels around it and at most `closest` pixels for a metre. */
export function middleOfBox(box: Box, width: number, height: number, margin?: number, closest = Infinity): Middle {
  const zoom = Math.min(fitCamera(box, width, height, margin).zoom, closest)
  return { at: [(box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2], metres: height / zoom }
}
