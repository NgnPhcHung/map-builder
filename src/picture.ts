// The maths of the screenshot under the map, without the browser. At turn 0 picture right is +X and picture down is +Z.
import type { Box, Point } from './curve.ts'
import { LIMITS } from './map-file.ts'
import type { Middle } from './view.ts'

/** x, z: the middle of the picture in the world. scale: metres for one picture pixel. turn: radians, the same way round as objects. */
export type Place = { x: number; z: number; scale: number; turn: number }
export type Size = { width: number; height: number }
/** found: ids of the roads found in the picture. ratio: metres in real life for one metre on the map; none means 1. */
export type Kept = { place: Place; first: Place; opacity: number; shown: boolean; found?: readonly string[]; ratio?: number }

export const MIN_PIXELS = 10 // between the two points of the scale
export const MIN_SCALE = 0.001
export const MAX_SCALE = 1_000
export const FIRST_RATIO = 5
export const MAX_RATIO = 1_000
export const REAL_SIDE = 250_000 // metres: the long side of a new picture in real life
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

export const ratioOf = ({ ratio = 1 }: Pick<Kept, 'ratio'>): number => ratio
export const isRatio = (value: unknown): value is number => typeof value === 'number' && value >= 1 && value <= MAX_RATIO
export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** A new picture: in the middle of the view. What it shows in real life is not known, so its long side counts as REAL_SIDE. */
export function fitPlace({ width, height }: Size, { minX, maxX, minZ, maxZ }: Box, ratio: number): Place {
  return { x: clamp((minX + maxX) / 2), z: clamp((minZ + maxZ) / 2), scale: clampScale(REAL_SIDE / ratio / Math.max(width, height)), turn: 0 }
}

/** Where the camera shows the whole picture, with a bit around it, on a stage of this size. For a picture that is not turned, as a new one is. */
export function viewOf({ x, z, scale }: Place, { width, height }: Size, stageWidth: number, stageHeight: number): Middle {
  // A short window leaves the stage no height, and the metres must stay a number
  return { at: [x, z], metres: (Math.max(height, (width * stageHeight) / Math.max(stageWidth, 1)) * scale) / 0.9 }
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
  'shown' in value && typeof value.shown === 'boolean' &&
  (!('found' in value) || value.found === undefined || (Array.isArray(value.found) && value.found.every((id) => typeof id === 'string'))) &&
  (!('ratio' in value) || value.ratio === undefined || isRatio(value.ratio))
