// From dotto's camera.ts: metres instead of pixels, smooth zoom. zoom = CSS pixels per metre.
import type { Box, Point } from './curve.ts'

export type Camera = { readonly zoom: number; readonly panX: number; readonly panY: number }

export const MIN_ZOOM = 0.1 // 4 km is 400 px
export const MAX_ZOOM = 200 // a 0.8 m pothole is 160 px

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

/** The box in the middle of the view, with `margin` pixels around it. */
export const fitCamera = ({ minX, maxX, minZ, maxZ }: Box, viewW: number, viewH: number, margin = 40): Camera => {
  const zoom = clampZoom(Math.min((viewW - 2 * margin) / (maxX - minX), (viewH - 2 * margin) / (maxZ - minZ)))
  return { zoom, panX: viewW / 2 - ((minX + maxX) / 2) * zoom, panY: viewH / 2 - ((minZ + maxZ) / 2) * zoom }
}

/** Keeps the world point under (sx, sy) in place. */
export const zoomAt = (cam: Camera, sx: number, sy: number, factor: number): Camera => {
  if (!(factor > 0) || !Number.isFinite(factor)) return cam
  const zoom = clampZoom(cam.zoom * factor)
  const ratio = zoom / cam.zoom
  return { zoom, panX: sx - (sx - cam.panX) * ratio, panY: sy - (sy - cam.panY) * ratio }
}

export const panBy = (cam: Camera, dx: number, dy: number): Camera => ({ ...cam, panX: cam.panX + dx, panY: cam.panY + dy })

export const screenToWorld = (cam: Camera, sx: number, sy: number): Point => [(sx - cam.panX) / cam.zoom, (sy - cam.panY) / cam.zoom]

export const worldToScreen = (cam: Camera, [x, z]: Point): [number, number] => [cam.panX + x * cam.zoom, cam.panY + z * cam.zoom]

/** The smallest of 1, 2, 5, 10, 20, ... metres that is at least `minPx` pixels on screen. */
export const gridStep = (zoom: number, minPx: number): number => {
  for (let tens = 1; ; tens *= 10) {
    for (const step of [tens, 2 * tens, 5 * tens]) if (step * zoom >= minPx) return step
  }
}
