// The Raise, Lower and Clear tools: one stroke paints the heights of the land corners. Never changes a list of the map.
import { distanceToSegment } from './curve.ts'
import type { Point } from './curve.ts'
import { LAND_STEP, inGarage } from './ground.ts'
import { LIMITS, segmentToBox } from './map-file.ts'
import type { LandCorner, MapFile } from './map-file.ts'

export type LandBrush = { mode: 'raise' | 'lower' | 'clear'; radius: number; step: number } // metres
export const LAND_STEPS = { min: 0.1, max: 10 } // metres for one press

// All heights here are whole tenths of a metre, so no sum drifts
const MOST = LIMITS.height * 10
const STRAIGHT = 26, DIAGONAL = 37 // the most between two neighbour corners: 1 m up on 1.5 m
const EDGE = LIMITS.coordinate / LAND_STEP
const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]] as const

const keyOf = (column: number, row: number) => column * 10000 + row

/** The most a corner can be above or below 0 when the land still has to come down to the garage corners. */
function toGarage(column: number, row: number): number {
  const across = Math.max(-column, 0, column - 4), down = Math.max(1 - row, 0, row - 8)
  return STRAIGHT * Math.max(across, down) + (DIAGONAL - STRAIGHT) * Math.min(across, down)
}

/** The corners of one move: in the circle, or the mouse went over their square, also with a small circle. */
function under(from: Point, to: Point, radius: number): [number, number][] {
  const half = LAND_STEP / 2
  const reach = Math.max(radius, half)
  // In short parts, so a long move does not look at the whole box around it
  const parts = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (4 * reach)))
  const between = (t: number): Point => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
  const found: [number, number][] = []
  for (let part = 0; part < parts; part++) {
    const a = between(part / parts), b = between((part + 1) / parts)
    const span = (axis: 0 | 1) => [Math.ceil((Math.min(a[axis], b[axis]) - reach) / LAND_STEP), Math.floor((Math.max(a[axis], b[axis]) + reach) / LAND_STEP)]
    const [left, right] = span(0), [top, bottom] = span(1)
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const x = column * LAND_STEP, z = row * LAND_STEP
        if (distanceToSegment([x, z], a, b) <= radius || segmentToBox(a, b, { minX: x - half, maxX: x + half, minZ: z - half, maxZ: z + half }) === 0) found.push([column, row])
      }
    }
  }
  return found
}

/** One stroke. `land` is the new list, only if the move changed a corner; an empty list when all is at 0. */
export function createLandStroke(map: MapFile, { mode, radius, step }: LandBrush) {
  const corners = new Map<number, LandCorner>()
  for (const corner of map.land ?? []) corners.set(keyOf(corner[0], corner[1]), corner)
  // The heights from before the press, of the corners that this stroke changed
  const before = new Map<number, number>()
  const garage = map.gates.length === 0
  const rise = Math.round(step * 10)
  // Stays for the whole stroke, so the notice is still there at its end
  let full = false

  const heightOf = (key: number) => Math.round((corners.get(key)?.[2] ?? 0) * 10)
  const startOf = (key: number) => before.get(key) ?? heightOf(key)
  const free = (column: number, row: number) => Math.abs(column) <= EDGE && Math.abs(row) <= EDGE && !(garage && inGarage(column, row))

  return (from: Point, to: Point): { land?: LandCorner[]; full: boolean } => {
    const old = new Map<number, LandCorner | undefined>()
    const changed: [number, number][] = []
    const put = (column: number, row: number, height: number) => {
      const key = keyOf(column, row)
      if (height === heightOf(key)) return
      if (!old.has(key)) old.set(key, corners.get(key))
      if (!before.has(key)) before.set(key, heightOf(key))
      if (height) corners.set(key, [column, row, height / 10])
      else corners.delete(key)
      changed.push([column, row])
    }

    for (const [column, row] of under(from, to, radius)) {
      if (!free(column, row)) continue
      if (mode === 'clear') {
        put(column, row, 0)
        continue
      }
      const key = keyOf(column, row), sign = mode === 'raise' ? 1 : -1
      const most = garage ? Math.min(MOST, toGarage(column, row)) : MOST
      // Never back: a corner that is beyond this already stays there
      put(column, row, sign * Math.max(sign * heightOf(key), Math.min(sign * startOf(key) + rise, most)))
    }

    // The land around goes along, as far as the steep rule needs. The list grows while it is read
    for (const [column, row] of changed) {
      const key = keyOf(column, row), height = heightOf(key)
      const up = height > startOf(key) ? 1 : -1
      for (const [x, z] of NEIGHBOURS) {
        if (!free(column + x, row + z)) continue
        const least = up * height - (x && z ? DIAGONAL : STRAIGHT)
        if (up * heightOf(keyOf(column + x, row + z)) < least) put(column + x, row + z, up * least)
      }
    }

    // A move that needs too many corners is not done at all: half of it would leave steep land
    if (corners.size > LIMITS.land) {
      full = true
      for (const [key, corner] of old) {
        if (corner) corners.set(key, corner)
        else corners.delete(key)
      }
      return { land: undefined, full }
    }
    return { land: old.size ? [...corners.values()] : undefined, full }
  }
}
