// The maths of the screenshot under the map, without the browser. At turn 0 picture right is +X and picture down is +Z.
import type { Box, Point } from './curve.ts'
import { LIMITS } from './map-file.ts'

/** x, z: the middle of the picture in the world. scale: metres for one picture pixel. turn: radians, the same way round as objects. */
export type Place = { x: number; z: number; scale: number; turn: number }
export type Size = { width: number; height: number }
export type Kept = { place: Place; first: Place; opacity: number; shown: boolean }

export const MIN_PIXELS = 10 // between the two points of the scale
export const MIN_SCALE = 0.001
export const MAX_SCALE = 100
export const MAX_PICTURE_BYTES = 20_000_000
export const MAX_SIDE = 8192
export const MAX_PIXELS = 40_000_000
export const TYPES = ['image/png', 'image/jpeg', 'image/webp']

const clamp = (value: number) => Math.min(LIMITS.coordinate, Math.max(-LIMITS.coordinate, value))

export function toWorld({ x, z, scale, turn }: Place, { width, height }: Size, [px, py]: Point): Point {
  const u = (px - width / 2) * scale, v = (py - height / 2) * scale
  const cos = Math.cos(turn), sin = Math.sin(turn)
  return [x + cos * u + sin * v, z - sin * u + cos * v]
}

export function toPicture({ x, z, scale, turn }: Place, { width, height }: Size, [wx, wz]: Point): Point {
  const dx = wx - x, dz = wz - z
  const cos = Math.cos(turn), sin = Math.sin(turn)
  return [(cos * dx - sin * dz) / scale + width / 2, (sin * dx + cos * dz) / scale + height / 2]
}

export const onPicture = ({ width, height }: Size, [px, py]: Point): boolean => px >= 0 && px <= width && py >= 0 && py <= height

/** In the middle of the view, a bit smaller than it. */
export function fitPlace({ width, height }: Size, { minX, maxX, minZ, maxZ }: Box): Place {
  const scale = Math.min((maxX - minX) / width, (maxZ - minZ) / height) * 0.9
  return { x: clamp((minX + maxX) / 2), z: clamp((minZ + maxZ) / 2), scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)), turn: 0 }
}

export const moveTo = (place: Place, x: number, z: number): Place => (Number.isFinite(x) && Number.isFinite(z) ? { ...place, x: clamp(x), z: clamp(z) } : place)

/** Around the middle of the picture. */
export const turnTo = (place: Place, turn: number): Place => (Number.isFinite(turn) ? { ...place, turn: Math.atan2(Math.sin(turn), Math.cos(turn)) } : place)

/** Points a and b are picture pixels; they get `metres` apart and a stays where it is in the world. A text is why not. */
export function scaleTo(place: Place, size: Size, a: Point, b: Point, metres: number): Place | string {
  const pixels = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (!(pixels >= MIN_PIXELS)) return 'The two points are too close'
  if (!(metres > 0) || !Number.isFinite(metres)) return 'The distance must be above 0'
  const scale = metres / pixels
  if (!(scale >= MIN_SCALE && scale <= MAX_SCALE)) return 'This distance makes the picture too small or too large'
  const next = { ...place, scale }
  const was = toWorld(place, size, a), now = toWorld(next, size, a)
  return moveTo(next, next.x + was[0] - now[0], next.z + was[1] - now[1])
}

const isPlace = (value: unknown): value is Place =>
  typeof value === 'object' && value !== null &&
  'x' in value && Number.isFinite(value.x) && 'z' in value && Number.isFinite(value.z) &&
  'turn' in value && Number.isFinite(value.turn) &&
  'scale' in value && typeof value.scale === 'number' && value.scale >= MIN_SCALE && value.scale <= MAX_SCALE

/** What the browser has stored, if it can be used. */
export const isKept = (value: unknown): value is Kept =>
  typeof value === 'object' && value !== null &&
  'place' in value && isPlace(value.place) && 'first' in value && isPlace(value.first) &&
  'opacity' in value && typeof value.opacity === 'number' && value.opacity >= 0 && value.opacity <= 1 &&
  'shown' in value && typeof value.shown === 'boolean'
