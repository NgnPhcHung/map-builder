// The Grass tool: one stroke paints or erases squares and keeps the border pieces right. Never changes a list of the map.
import { GRASS, GRASS_SIZE, grassNames } from './assets.ts'
import type { GrassKind } from './assets.ts'
import { distanceToSegment, partsOf } from './curve.ts'
import type { Point } from './curve.ts'
import { garageArea } from './garage.ts'
import { keyOf } from './ground.ts'
import { LIMITS, inGrassArea, segmentToBox } from './map-file.ts'
import type { Grass, GrassSquare, MapFile } from './map-file.ts'
import { pick } from './random.ts'
import { areaOf, boxInArea, circleInArea } from './walls.ts'

export type GrassBrush = { kind: GrassKind; radius: number }
type Square = { asset: string; plate: GrassSquare }

// The high side of the border plate for turn 0, 1, 2, 3: -Z, -X, +Z, +X
const SIDES = [[0, -1], [-1, 0], [0, 1], [1, 0]] as const
const [BORDER, ...PLAIN] = grassNames('Field_Mix')
const FIRST = -LIMITS.coordinate / GRASS_SIZE
const LAST = -FIRST - 1
const HALF_DIAGONAL = (GRASS_SIZE * Math.SQRT2) / 2

const isHigh = (square: Square | undefined) => {
  const kind = square && GRASS.get(square.asset)
  return kind === 'Field_High' || kind === 'Plate_High'
}

/** The squares of one step: the middle is in the circle, or the mouse went over the square, also with a small circle. A square can be there twice. */
function under(from: Point, to: Point, radius: number): [number, number][] {
  const found: [number, number][] = []
  for (const [a, b] of partsOf(from, to, 4 * Math.max(radius, GRASS_SIZE))) {
    const span = (axis: 0 | 1) => [
      Math.max(FIRST, Math.floor((Math.min(a[axis], b[axis]) - radius) / GRASS_SIZE)),
      Math.min(LAST, Math.floor((Math.max(a[axis], b[axis]) + radius) / GRASS_SIZE)),
    ]
    const [left, right] = span(0), [top, bottom] = span(1)
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const x = column * GRASS_SIZE, z = row * GRASS_SIZE
        const away = distanceToSegment([x + GRASS_SIZE / 2, z + GRASS_SIZE / 2], a, b)
        if (away <= radius || (away <= HALF_DIAGONAL && segmentToBox(a, b, { minX: x, maxX: x + GRASS_SIZE, minZ: z, maxZ: z + GRASS_SIZE }) === 0)) found.push([column, row])
      }
    }
  }
  return found
}

/** One stroke, or with `erase` one stroke of the eraser. `grass` is the new list, only if the step changed a square. */
export function createGrassStroke(map: MapFile, { kind, radius }: GrassBrush, erase: boolean, random: () => number) {
  const squares = new Map<number, Square>()
  for (const { asset, plates } of map.grass ?? []) for (const plate of plates) squares.set(keyOf(plate[0], plate[1]), { asset, plate })
  const walls = map.walls.map(areaOf)
  const garage = map.garage && garageArea(map.garage)
  // A High field has the dark _B only on 1 of 3 squares: _A is in the list twice
  const names = kind === 'Field_High' ? [...grassNames(kind), ...grassNames(kind).slice(0, 1)] : grassNames(kind)

  const put = (asset: string, column: number, row: number, turn = Math.floor(random() * 4)) => squares.set(keyOf(column, row), { asset, plate: [column, row, turn] })

  const allowed = (column: number, row: number) => {
    const x = column * GRASS_SIZE, z = row * GRASS_SIZE
    if (!inGrassArea(column, row) || walls.some((area) => circleInArea(area, [x + GRASS_SIZE / 2, z + GRASS_SIZE / 2], 0))) return false
    // The whole square counts, also an edge that only touches
    return !garage || !boxInArea(garage, { minX: x, maxX: x + GRASS_SIZE, minZ: z, maxZ: z + GRASS_SIZE })
  }

  /** A mixed field square beside high grass is the border piece with its high side to it; without high grass it is not. */
  const fit = (column: number, row: number) => {
    const square = squares.get(keyOf(column, row))
    if (!square || GRASS.get(square.asset) !== 'Field_Mix') return
    const high = SIDES.flatMap(([x, z], turn) => (isHigh(squares.get(keyOf(column + x, row + z))) ? [turn] : []))
    const border = square.asset === BORDER
    if (!high.length) {
      if (border) put(pick(PLAIN, random), column, row)
    } else if (!border || !high.includes(square.plate[2])) put(BORDER, column, row, high[0])
  }

  const list = (): Grass[] => {
    const lists = new Map<string, GrassSquare[]>()
    for (const { asset, plate } of squares.values()) {
      const plates = lists.get(asset)
      if (plates) plates.push(plate)
      else lists.set(asset, [plate])
    }
    return [...lists].map(([asset, plates]) => ({ asset, plates }))
  }

  // Stays for the whole stroke, so the notice is still there at its end
  let full = false

  return (from: Point, to: Point): { grass?: Grass[]; full: boolean } => {
    const changed: [number, number][] = []
    for (const [column, row] of under(from, to, radius)) {
      const old = squares.get(keyOf(column, row))
      if (erase) {
        if (!squares.delete(keyOf(column, row))) continue
      } else {
        // The same kind again keeps its plate and turn
        if ((old && GRASS.get(old.asset) === kind) || !allowed(column, row)) continue
        if (!old && squares.size >= LIMITS.grass) {
          full = true
          continue
        }
        put(pick(names, random), column, row)
      }
      changed.push([column, row])
    }
    for (const [column, row] of changed) {
      fit(column, row)
      for (const [x, z] of SIDES) fit(column + x, row + z)
    }
    return { grass: changed.length ? list() : undefined, full }
  }
}
