// Where roads meet: the bridges, the warnings and the land look for the same places
import { alongOf, alongSegment, distanceToBox, lineOf } from './curve.ts'
import type { Box, Point, RoadLine, RoadPoint } from './curve.ts'

const PIECE = 8 // segments in one small box
const GROUP = 32 // chunks in one large box, for roads of many kilometres
const WIDEST = 50 // metres, the widest road of a map: a hand-made width must not make the search huge

// from and to are sample numbers
export type Span = Box & { from: number; to: number }

export type Chunk = Span & { pieces: Span[] }

// along: metres from the first point to each sample
type Index = { along: number[]; chunks: Chunk[]; groups: (Box & { chunks: Chunk[] })[] }

export type Measured = Index & { half: number; line: RoadLine; length: number }

// i and j are the segments that meet; at and there are metres along the two roads
type Meeting = { at: number; there: number; i: number; j: number }

const boxOf = (points: Point[]): Box => ({
  minX: Math.min(...points.map(([x]) => x)),
  maxX: Math.max(...points.map(([x]) => x)),
  minZ: Math.min(...points.map(([, z]) => z)),
  maxZ: Math.max(...points.map(([, z]) => z)),
})

export function gap(a: Box, b: Box): number {
  const x = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0), z = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ, 0)
  return Math.sqrt(x * x + z * z)
}

const indexes = new WeakMap<RoadLine, Index>()

/** The lengths and the small boxes of a road, calculated once for each line. */
function indexOf(line: RoadLine): Index {
  const known = indexes.get(line)
  if (known) return known
  const { samples } = line
  const along = alongOf(samples)
  const chunks = line.chunks.map((chunk) => ({
    ...chunk,
    pieces: Array.from({ length: Math.ceil((chunk.to - chunk.from) / PIECE) }, (_, k) => {
      const from = chunk.from + k * PIECE
      const to = Math.min(from + PIECE, chunk.to)
      return { ...boxOf(samples.slice(from, to + 1)), from, to }
    }),
  }))
  const groups = Array.from({ length: Math.ceil(chunks.length / GROUP) }, (_, k) => {
    const part = chunks.slice(k * GROUP, (k + 1) * GROUP)
    return { ...boxOf(part.flatMap(({ minX, maxX, minZ, maxZ }): Point[] => [[minX, minZ], [maxX, maxZ]])), chunks: part }
  })
  const index = { along, chunks, groups }
  indexes.set(line, index)
  return index
}

export function measureLine(points: RoadPoint[], width: number): Measured {
  const line = lineOf(points)
  const index = indexOf(line)
  return { ...index, half: width > 0 ? Math.min(width, WIDEST) / 2 : 0, line, length: index.along[index.along.length - 1] ?? 0 }
}

/** The place `at` metres along the road. */
export function pointAt({ line: { samples }, along }: Measured, at: number): Point {
  let low = 0
  let high = along.length - 2
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (along[middle] <= at) low = middle
    else high = middle - 1
  }
  const part = along[low + 1] - along[low]
  const t = part > 0 ? Math.min(Math.max((at - along[low]) / part, 0), 1) : 0
  const [ax, az] = samples[low], [bx, bz] = samples[low + 1]
  return [ax + t * (bx - ax), az + t * (bz - az)]
}

/** Where a to b meets c to d, as a part of each. */
function meet(a: Point, b: Point, c: Point, d: Point): [number, number] | undefined {
  const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1]
  const cross = rx * sz - rz * sx
  if (cross === 0) return
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / cross
  const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / cross
  // A crossing at a sample can fall a hair outside both parts next to it
  if (Math.min(t, u) >= -1e-9 && Math.max(t, u) <= 1 + 1e-9) return [t, u]
}

/** Where the two middle lines meet, in order along `upper`. */
export function meetings(upper: Measured, lower: Measured): Meeting[] {
  const a = upper.line.samples, b = lower.line.samples
  const found: Meeting[] = []
  for (const mine of upper.chunks) {
    if (gap(mine, lower.line) > 0) continue
    for (const theirs of lower.groups.flatMap((group) => (gap(mine, group) > 0 ? [] : group.chunks))) {
      if (gap(mine, theirs) > 0) continue
      for (const own of mine.pieces) {
        for (const other of theirs.pieces) {
          if (gap(own, other) > 0) continue
          for (let i = own.from; i < own.to; i++) {
            for (let j = other.from; j < other.to; j++) {
              const hit = meet(a[i], a[i + 1], b[j], b[j + 1])
              if (hit) found.push({ at: upper.along[i] + hit[0] * (upper.along[i + 1] - upper.along[i]), there: lower.along[j] + hit[1] * (lower.along[j + 1] - lower.along[j]), i, j })
            }
          }
        }
      }
    }
  }
  return found.sort((first, second) => first.at - second.at)
}

// Squared distances, and no Math.hypot: the land looks for the nearest place millions of times
function toBox(x: number, z: number, { minX, maxX, minZ, maxZ }: Box): number {
  const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0
  const dz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0
  return dx * dx + dz * dz
}

function toSegment(x: number, z: number, a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const length = dx * dx + dz * dz
  const along = length === 0 ? 0 : ((x - a[0]) * dx + (z - a[1]) * dz) / length
  const t = along < 0 ? 0 : along > 1 ? 1 : along
  const u = x - a[0] - t * dx, v = z - a[1] - t * dz
  return u * u + v * v
}

/**
 * The nearest place in these chunks within `reach`: how far it is, `at` metres along the road, its chunk and segment.
 * `guess` is the segment found for a place near by: it makes the search skip more.
 */
export function nearest([x, z]: Point, { line: { samples }, along }: Measured, chunks: readonly Chunk[], reach: number, guess = -1) {
  let best = reach * reach
  // A hair more than the guess: in float numbers the box of a segment can look farther than the segment itself
  if (guess >= 0) best = Math.min(best, toSegment(x, z, samples[guess], samples[guess + 1]) + 1e-9)
  let place = -1
  let found = chunks[0]
  for (const chunk of chunks) {
    if (toBox(x, z, chunk) > best) continue
    for (const piece of chunk.pieces) {
      if (toBox(x, z, piece) > best) continue
      for (let i = piece.from; i < piece.to; i++) {
        const away = toSegment(x, z, samples[i], samples[i + 1])
        if (away > best) continue
        best = away
        place = i
        found = chunk
      }
    }
  }
  if (place < 0) return
  const part = Math.min(Math.max(alongSegment([x, z], samples[place], samples[place + 1]), 0), 1)
  return { at: along[place] + part * (along[place + 1] - along[place]), away: Math.sqrt(best), chunk: found, place }
}

const placeNear = (p: Point, road: Measured, reach: number): number | undefined => (distanceToBox(p, road.line) > reach ? undefined : nearest(p, road, road.chunks, reach)?.at)

/** What `find` says of two roads, calculated once for each pair of lines. */
export function perPair<R extends Measured, T>(find: (first: R, second: R) => T) {
  const known = new WeakMap<RoadLine, WeakMap<RoadLine, { halves: [number, number]; found: T }>>()
  return (first: R, second: R): T => {
    let pairs = known.get(first.line)
    if (!pairs) known.set(first.line, (pairs = new WeakMap()))
    let pair = pairs.get(second.line)
    if (pair?.halves[0] !== first.half || pair.halves[1] !== second.half) pairs.set(second.line, (pair = { halves: [first.half, second.half], found: find(first, second) }))
    return pair.found
  }
}

/** The places where two roads cross, or one ends on the other. at: metres along the first road, there: along the second. */
export const placesOf = perPair((first: Measured, second: Measured): { at: number; there: number }[] => {
  if (gap(first.line, second.line) > first.half + second.half) return []
  return [
    ...meetings(first, second),
    ...[0, first.length].flatMap((at) => {
      const there = placeNear(pointAt(first, at), second, second.half)
      return there === undefined ? [] : [{ at, there }]
    }),
    ...[0, second.length].flatMap((there) => {
      const at = placeNear(pointAt(second, there), first, first.half)
      return at === undefined ? [] : [{ at, there }]
    }),
  ]
})
