// What the panels and the map share. No Three.js here: the first page loads this file
import { fitZoom } from './camera.ts'
import type { Box, Point } from './curve.ts'
import { HOUSE, KEEP_FREE } from './map-file.ts'
import type { MapObject } from './map-file.ts'

export type Middle = { at: Point; metres: number } // the place in the middle of the picture, and how many metres its height shows there

export type ViewControls = {
  zoom: (factor: number) => void
  fit: () => void
  goTo: (id: string) => void // also selects it
  middle: () => Middle
  isPressed: () => boolean // a mouse button holds a thing or a stroke
  space: (down: boolean) => void
  dropBox: () => void // the box that is being pulled goes, and chooses nothing
}

export const HIT = 8 // pixels around a point
export const SLOP = 3 // pixels a press may move and still be a click

const GARAGE: Box = {
  minX: Math.min(HOUSE.minX, KEEP_FREE.minX),
  maxX: Math.max(HOUSE.maxX, KEEP_FREE.maxX),
  minZ: Math.min(HOUSE.minZ, KEEP_FREE.minZ),
  maxZ: Math.max(HOUSE.maxZ, KEEP_FREE.maxZ),
}

/** Where the map opens, and what "Fit to garage" shows. At 50 m the house alone would fill the picture from above. */
export const AT_GARAGE: Middle = { at: [(GARAGE.minX + GARAGE.maxX) / 2, (GARAGE.minZ + GARAGE.maxZ) / 2], metres: 100 }

/** The metres that one pixel shows, for a camera without perspective and a picture this many pixels tall. */
export const metresPerPixel = ({ top, bottom, zoom }: { top: number; bottom: number; zoom: number }, height: number) => (top - bottom) / zoom / height

// -- The box around objects --

export type Pixel = readonly [x: number, y: number] // on the picture, from its top left corner

/** The place of the picture nearest to `at`. A box ends there, so that it takes only objects that are seen. */
export const inPicture = ([x, y]: Pixel, { clientWidth, clientHeight }: { clientWidth: number; clientHeight: number }): Pixel =>
  [Math.min(Math.max(x, 0), clientWidth), Math.min(Math.max(y, 0), clientHeight)]

/** The ids of the objects whose foot, where `foot` sees it on the picture, is inside the box from `a` to `b`. */
export function idsInBox(objects: readonly MapObject[], foot: (object: MapObject) => Pixel | undefined, [ax, ay]: Pixel, [bx, by]: Pixel): string[] {
  const left = Math.min(ax, bx), right = Math.max(ax, bx), top = Math.min(ay, by), bottom = Math.max(ay, by)
  return objects.filter((object) => {
    const at = foot(object)
    return at !== undefined && at[0] >= left && at[0] <= right && at[1] >= top && at[1] <= bottom
  }).map(({ id }) => id)
}

/** Shows the box from `a` to `b` in its element; without them it goes. */
export function showBox(element: HTMLElement | null, a?: Pixel, b?: Pixel) {
  if (!element) return
  element.hidden = !a || !b
  if (a && b) Object.assign(element.style, { left: `${Math.min(a[0], b[0])}px`, top: `${Math.min(a[1], b[1])}px`, width: `${Math.abs(b[0] - a[0])}px`, height: `${Math.abs(b[1] - a[1])}px` })
}

/** The middle that shows the whole box in a picture of this size, with `margin` pixels around it and at most `closest` pixels for a metre. */
export function middleOfBox(box: Box, width: number, height: number, margin?: number, closest = Infinity): Middle {
  const zoom = Math.min(fitZoom(box, width, height, margin), closest)
  return { at: [(box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2], metres: height / zoom }
}
