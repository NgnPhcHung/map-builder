// How near a box is shown, and the length of the scale bar. zoom = CSS pixels per metre.
import type { Box } from './curve.ts'

export const MIN_ZOOM = 0.1 // 4 km is 400 px
export const MAX_ZOOM = 200 // a 0.8 m pothole is 160 px

/** The zoom that shows the whole box, with `margin` pixels around it. */
export const fitZoom = ({ minX, maxX, minZ, maxZ }: Box, viewW: number, viewH: number, margin = 40): number => {
  // At least 1 px: no room for a box of one point is 0 / 0, and the scale bar never ends on that
  const room = (view: number) => Math.max(view - 2 * margin, 1)

  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(room(viewW) / (maxX - minX), room(viewH) / (maxZ - minZ))))
}

/** The smallest of 1, 2, 5, 10, 20, ... metres that is at least `minPx` pixels on screen. */
export const gridStep = (zoom: number, minPx: number): number => {
  for (let tens = 1; ; tens *= 10) {
    for (const step of [tens, 2 * tens, 5 * tens]) if (step * zoom >= minPx) return step
  }
}
