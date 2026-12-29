// The maths of a wall row. A row runs along its own +X, the hill is on its own +Z.
import { WALL_KINDS, WALL_STEPS } from './assets.ts'
import type { WallKind } from './assets.ts'
import type { Box, Point, RoadLine } from './curve.ts'
import { distanceToSegment } from './curve.ts'
import type { Wall } from './map-file.ts'

export type Place = { x: number; z: number; turn: number }
export type Shape = Box & { points: Point[] } // convex, with its box
export type Area = Box & { shapes: Shape[] } // the start end, one shape per piece, the finish end

const { length: LENGTH, radius: RADIUS, angle: ANGLE } = WALL_STEPS
const sideOf = (piece: string) => (piece === 'Curve_Left' ? 1 : piece === 'Curve_Right' ? -1 : 0)
// An opened file can have an unknown kind: it must still be seen, to be deleted
const kindOf = (asset: string): WallKind => WALL_KINDS.get(asset) ?? { label: asset, straights: ['Straight'], depth: 8.5, end: 6 }

export const piecesOf = (kind: WallKind): string[] => [...kind.straights, 'Curve_Left', 'Curve_Right']

/** Turned as Three.js turns around y. */
export const toWorld = ({ x, z, turn }: Place, [along, back]: Point): Point => [x + along * Math.cos(turn) + back * Math.sin(turn), z - along * Math.sin(turn) + back * Math.cos(turn)]

/** In the frame of the piece: `part` 0 to 1 along it, `back` metres behind the wall line. */
function local(piece: string, part: number, back: number): Point {
  const side = sideOf(piece)
  if (!side) return [part * LENGTH, back]
  const r = RADIUS + side * back
  return [r * Math.sin(part * ANGLE), side * (r * Math.cos(part * ANGLE) - RADIUS)]
}

export const onPiece = (place: Place, piece: string, part: number, back = 0): Point => toWorld(place, local(piece, part, back))

/** The start of each piece, and last the place of End_Finish. */
export function placesOf({ x, z, turn, pieces }: Wall): Place[] {
  const places: Place[] = [{ x, z, turn }]
  for (const piece of pieces) {
    const last = places[places.length - 1]
    const [nextX, nextZ] = onPiece(last, piece, 1)
    places.push({ x: nextX, z: nextZ, turn: last.turn + sideOf(piece) * ANGLE })
  }
  return places
}

function boxAround(points: readonly Point[]): Box {
  const xs = points.map(([x]) => x), zs = points.map(([, z]) => z)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}
export const shape = (points: Point[]): Shape => ({ points, ...boxAround(points) })
export const areaFrom = (shapes: Shape[]): Area => ({ shapes, ...boxAround(shapes.flatMap(({ points }) => points)) })

function pieceShape(place: Place, piece: string, depth: number): Shape {
  const side = sideOf(piece)
  const at = (part: number, back: number) => onPiece(place, piece, part, back)
  const points = [at(0, 0), at(1, 0), at(1, depth), at(0, depth)]
  // A chord would cut off the outer side of a curve: a corner on both tangents covers it
  const outer = side > 0 ? depth : 0
  const corner = () => at(0.5, side * ((RADIUS + side * outer) / Math.cos(ANGLE / 2) - RADIUS))
  if (side > 0) points.splice(3, 0, corner())
  if (side < 0) points.splice(1, 0, corner())
  return shape(points)
}

const areas = new WeakMap<Wall, Area>()

/** The ground of the whole row, calculated once for each wall. */
export function areaOf(wall: Wall): Area {
  let area = areas.get(wall)
  if (area) return area
  const { depth, end } = kindOf(wall.asset)
  const places = placesOf(wall)
  const endShape = (place: Place, from: number) => shape(([[from, 0], [from + end, 0], [from + end, depth], [from, depth]] satisfies Point[]).map((p) => toWorld(place, p)))
  const shapes = [endShape(places[0], -end), ...wall.pieces.map((piece, i) => pieceShape(places[i], piece, depth)), endShape(places[places.length - 1], 0)]
  area = areaFrom(shapes)
  areas.set(wall, area)
  return area
}

const near = (box: Box, { minX, maxX, minZ, maxZ }: Box, reach: number) => box.minX - reach <= maxX && box.maxX + reach >= minX && box.minZ - reach <= maxZ && box.maxZ + reach >= minZ

/** 0 inside the shape. */
export function distanceToShape(p: Point, { points }: Shape): number {
  let left = false, right = false
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    const side = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    left ||= side > 0
    right ||= side < 0
  }
  if (!left || !right) return 0
  return Math.min(...points.map((a, i) => distanceToSegment(p, a, points[(i + 1) % points.length])))
}

/** Whether the two areas share ground; touching does not count. */
export function areasOverlap(a: Area, b: Area): boolean {
  return near(a, b, 0) && a.shapes.some((one) => b.shapes.some((two) => near(one, two, 0) && !apart(one, two) && !apart(two, one)))
}

/** Whether a side of `a` has all of `b` outside it, or on it. Both are convex. */
function apart({ points: a }: Shape, { points: b }: Shape): boolean {
  return a.some((from, i) => {
    const to = a[(i + 1) % a.length]
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    const across = ([x, z]: Point) => ((x - from[0]) * (to[1] - from[1]) - (z - from[1]) * (to[0] - from[0])) / length
    const own = a.map(across), other = b.map(across)
    return Math.min(...other) >= Math.max(...own) - TOUCH || Math.max(...other) <= Math.min(...own) + TOUCH
  })
}

const TOUCH = 1e-6 // metres

const turnOf = (a: Point, b: Point, c: Point) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
const cross = (a: Point, b: Point, c: Point, d: Point) => turnOf(a, b, c) * turnOf(a, b, d) < 0 && turnOf(c, d, a) * turnOf(c, d, b) < 0

/** Whether the segment comes within `reach` of the shape. */
function segmentNear(a: Point, b: Point, shape: Shape, reach: number): boolean {
  if (distanceToShape(a, shape) <= reach || distanceToShape(b, shape) <= reach) return true
  return shape.points.some((c, i) => cross(a, b, c, shape.points[(i + 1) % shape.points.length]) || distanceToSegment(c, a, b) <= reach)
}

const boxOfSegment = (a: Point, b: Point): Box => ({ minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) })

export function circleInArea(area: Area, [x, z]: Point, radius: number): boolean {
  if (x < area.minX - radius || x > area.maxX + radius || z < area.minZ - radius || z > area.maxZ + radius) return false
  return area.shapes.some((shape) => x >= shape.minX - radius && x <= shape.maxX + radius && z >= shape.minZ - radius && z <= shape.maxZ + radius && distanceToShape([x, z], shape) <= radius)
}

export function roadInArea(area: Area, { samples, chunks }: RoadLine, half: number): boolean {
  return chunks.some((chunk) => {
    if (!near(chunk, area, half)) return false
    for (let i = chunk.from; i < chunk.to; i++) {
      const a = samples[i], b = samples[i + 1]
      const box = boxOfSegment(a, b)
      if (near(box, area, half) && area.shapes.some((shape) => near(box, shape, half) && segmentNear(a, b, shape, half))) return true
    }
    return false
  })
}

export function boxInArea(area: Area, box: Box): boolean {
  if (!near(box, area, 0)) return false
  const corners: Point[] = [[box.minX, box.minZ], [box.maxX, box.minZ], [box.maxX, box.maxZ], [box.minX, box.maxZ]]
  return area.shapes.some((shape) => {
    const [x, z] = shape.points[0]
    return (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) || corners.some((a, i) => segmentNear(a, corners[(i + 1) % 4], shape, 0))
  })
}

// Rounded so that twice the other side gives the same numbers back
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0

/** The same line walked from its end: the order turns around, left and right swap, the hill changes side. */
export function otherSide(wall: Wall): Wall {
  const places = placesOf(wall)
  const { x, z, turn } = places[places.length - 1]
  const pieces = wall.pieces.toReversed().map((piece) => (piece === 'Curve_Left' ? 'Curve_Right' : piece === 'Curve_Right' ? 'Curve_Left' : piece))
  const back = turn + Math.PI
  return { ...wall, x: round(x), z: round(z), turn: round(Math.atan2(Math.sin(back), Math.cos(back))), pieces }
}

/** The straight piece that follows these pieces: kinds with two of them alternate. */
export function nextStraight(asset: string, pieces: readonly string[]): string {
  const { straights } = kindOf(asset)
  const last = pieces.findLast((piece) => !sideOf(piece))
  return straights[(straights.indexOf(last ?? '') + 1) % straights.length]
}

export function withKind(wall: Wall, asset: string): Wall {
  const { straights } = kindOf(asset)
  const pieces: string[] = []
  for (const piece of wall.pieces) pieces.push(sideOf(piece) || straights.includes(piece) ? piece : nextStraight(asset, pieces))
  return { ...wall, asset, pieces }
}
