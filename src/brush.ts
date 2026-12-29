// The pure part of the brush: which objects one move of a stroke adds.
import { ASSETS } from './assets.ts'
import type { Asset } from './assets.ts'
import { lineOf } from './curve.ts'
import type { Point } from './curve.ts'
import { garageArea } from './garage.ts'
import { keyOf } from './ground.ts'
import { newObject, shapesOf } from './items.ts'
import { LIMITS, roadUnder } from './map-file.ts'
import type { MapFile, MapObject } from './map-file.ts'
import { areaOf, circleInArea } from './walls.ts'

export type Density = 'thin' | 'normal' | 'dense'
export type Brush = { group: Asset['group']; kinds: readonly string[]; radius: number; density: Density } // radius in metres

export const BRUSH_RADIUS = { min: 1, max: 50 }
export const ROW_GAP = { min: 1, max: 50 } // metres
export const TREE_LEAN = 1 // metres, as in ../buildrideroam/src/layout.ts

// All estimates. Trees: part of the two crowns. Rocks: metres between them. Bushes and small: times the two radii.
const SPACING: Record<Asset['group'], Record<Density, number>> = {
  tree: { thin: 0.9, normal: 0.65, dense: 0.45 },
  rock: { thin: 3, normal: 1, dense: 0.1 },
  bush: { thin: 1.8, normal: 1.2, dense: 0.85 },
  small: { thin: 2.5, normal: 1.4, dense: 0.9 },
}

type Body = { group: Asset['group']; r: number; crown: number }

/** The smallest distance between two centres. Trunks and rocks never overlap. */
export function spacing(a: Body, b: Body, density: Density): number {
  const touch = a.r + b.r
  if (a.group !== b.group) return touch
  const value = SPACING[a.group][density]
  if (a.group === 'tree') return Math.max(touch, (a.crown + b.crown) * value)
  return a.group === 'rock' ? touch + value : touch * value
}

export function bodyOf(asset: string, scale: number): Body | undefined {
  const known = ASSETS.get(asset)
  return known && { group: known.group, r: known.radius * scale, crown: (known.crown ?? 0) * scale }
}

const CELL = 4 // metres
const ATTEMPTS = 150 // most places tried for one circle
const PER_MOVE = 300 // shared by the circles of one long move
const cellOf = (value: number) => Math.floor(value / CELL)

/** What stands already, in a grid, so that a new place is checked against its neighbours only. */
function createBodies() {
  const grid = new Map<number, (Body & { x: number; z: number })[]>()
  let maxR = 0, maxCrown = 0
  const add = ({ asset, x, z, scale }: MapObject) => {
    // A huge scale from an opened file must not freeze the search
    const body = bodyOf(asset, Math.min(Math.abs(scale), 1.5))
    if (!body) return
    maxR = Math.max(maxR, body.r)
    maxCrown = Math.max(maxCrown, body.crown)
    const key = keyOf(cellOf(x), cellOf(z))
    const cell = grid.get(key)
    if (cell) cell.push({ ...body, x, z })
    else grid.set(key, [{ ...body, x, z }])
  }
  /** True when something stands nearer to this place than `apart` says for it. */
  const crowded = (body: Body, x: number, z: number, apart: (other: Body) => number) => {
    const reach = Math.max(body.r + maxR, apart({ group: body.group, r: maxR, crown: maxCrown }))
    for (let column = cellOf(x - reach); column <= cellOf(x + reach); column++) {
      for (let row = cellOf(z - reach); row <= cellOf(z + reach); row++) {
        for (const other of grid.get(keyOf(column, row)) ?? []) {
          const least = apart(other)
          if ((other.x - x) ** 2 + (other.z - z) ** 2 < least * least) return true
        }
      }
    }
    return false
  }
  return { add, crowded }
}

/** Says whether this body is off the roads, the walls and the garage place. */
function createGround({ roads, walls, garage }: MapFile) {
  const lines = roads.map(({ width, points }) => ({ half: width / 2, line: lineOf(points) }))
  const areas = walls.map(areaOf)
  return (body: Body, at: Point) => {
    // A tree keeps its whole crown off the road, the others their footprint
    const reach = body.group === 'tree' ? body.crown + TREE_LEAN : body.r
    if (roadUnder(at, reach, lines) || areas.some((area) => circleInArea(area, at, reach))) return false
    return !garage || !circleInArea(garageArea(garage), at, body.r)
  }
}

/** One stroke. The grid of neighbours lives as long as the stroke. */
export function createStroke(map: MapFile, { group, kinds, radius, density }: Brush, random: () => number) {
  const standing = createBodies()
  map.objects.forEach(standing.add)
  const free = createGround(map)

  // A middle sized object of the mix, to choose how many places to try
  const middle = kinds.map((kind) => bodyOf(shapesOf(kind)[0] ?? kind, 1))
  const mean = (pick: (body: Body) => number) => middle.reduce((sum, body) => sum + (body ? pick(body) : 0), 0) / middle.length
  const typical: Body = { group, r: mean((body) => body.r), crown: mean((body) => body.crown) }
  const attempts = Math.max(3, Math.min(ATTEMPTS, Math.ceil((2 * Math.PI * radius ** 2) / spacing(typical, typical, density) ** 2)))

  const tryAt = (x: number, z: number): MapObject | undefined => {
    if (Math.abs(x) > LIMITS.coordinate || Math.abs(z) > LIMITS.coordinate) return
    const next = newObject(kinds[Math.floor(random() * kinds.length)], [x, z], random)
    const body = bodyOf(next.asset, next.scale)
    if (!body || standing.crowded(body, x, z, (other) => spacing(body, other, density)) || !free(body, [x, z])) return
    standing.add(next)
    return next
  }

  /** The new objects for a move of the brush from `from` to `to`, no more than `room`. */
  return (from: Point, to: Point, room: number): MapObject[] => {
    const added: MapObject[] = []
    // Circles along the way, so a fast move leaves no gaps
    const circles = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (radius / 2)))
    const tries = Math.min(attempts, Math.ceil(PER_MOVE / circles))
    for (let c = 1; c <= circles; c++) {
      const cx = from[0] + ((to[0] - from[0]) * c) / circles, cz = from[1] + ((to[1] - from[1]) * c) / circles
      for (let i = 0; i < tries && added.length < room; i++) {
        const away = radius * Math.sqrt(random()), angle = 2 * Math.PI * random()
        const next = tryAt(cx + away * Math.cos(angle), cz + away * Math.sin(angle))
        if (next) added.push(next)
      }
    }
    return added
  }
}

/** A row along a line: an object at each `gap` metres from its start. Object number n keeps its look while the line is moved, and a place where it may not stand stays empty. */
export function createRow(map: MapFile, kinds: readonly string[], gap: number, random: () => number) {
  const standing = createBodies()
  map.objects.forEach(standing.add)
  const free = createGround(map)
  const looks: MapObject[] = []

  /** The whole row for this line, no more than `room`. */
  return (from: Point, to: Point, room: number): MapObject[] => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    const [alongX, alongZ] = length ? [(to[0] - from[0]) / length, (to[1] - from[1]) / length] : [0, 0]
    const row = createBodies()
    const added: MapObject[] = []
    // A line of exactly 30 m has its object at 30 m, also when the length is a hair short
    for (let n = 0; n * gap <= length + 1e-6 && added.length < room; n++) {
      const x = from[0] + alongX * n * gap, z = from[1] + alongZ * n * gap
      if (Math.abs(x) > LIMITS.coordinate || Math.abs(z) > LIMITS.coordinate) break
      looks[n] ??= newObject(kinds[Math.floor(random() * kinds.length)], [x, z], random)
      const next = { ...looks[n], x, z }
      const body = bodyOf(next.asset, next.scale)
      if (!body) continue
      // Not in another trunk: no more space than that, as the distance is the one of the field
      const touch = (other: Body) => body.r + other.r
      if (standing.crowded(body, x, z, touch) || row.crowded(body, x, z, touch) || !free(body, [x, z])) continue
      row.add(next)
      added.push(next)
    }
    return added
  }
}
