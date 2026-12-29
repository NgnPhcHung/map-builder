// Deep imports: the first page stays small, with only the curve of Three.js in it
import { CatmullRomCurve3 } from 'three/src/extras/curves/CatmullRomCurve3.js'
import { Vector3 } from 'three/src/math/Vector3.js'

export type Point = [number, number] // x, z
export type RoadPoint = [number, number, number?] // x, z, height: no height is 0. The curve itself is flat.

export type Box = { minX: number; maxX: number; minZ: number; maxZ: number }

// samples are in order along the road; the box of the road and the chunk boxes let a distance search skip far parts
export type RoadLine = Box & { samples: Point[]; chunks: (Box & { from: number; to: number })[] }

const STEP = 0.5
const MIN_STEPS = 16
const CHUNK = 32

export function curveOf(points: RoadPoint[]): CatmullRomCurve3 {
  return new CatmullRomCurve3(points.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal')
}

/** How many samples the part from a to b gets. */
export const stepsOf = (a: RoadPoint, b: RoadPoint): number => Math.max(MIN_STEPS, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP))

export function roadLine(points: RoadPoint[]): RoadLine {
  const curve = curveOf(points)
  const parts = points.length - 1
  // An opened file can have a road without points
  const samples: Point[] = points.slice(0, 1).map(([x, z]) => [x, z])
  for (let i = 0; i < parts; i++) {
    const steps = stepsOf(points[i], points[i + 1])
    for (let k = 1; k <= steps; k++) {
      const { x, z } = curve.getPoint((i + k / steps) / parts)
      samples.push([x, z])
    }
  }
  const chunks: RoadLine['chunks'] = []
  // A road of one point has one chunk too, so that its box holds the point
  for (let from = 0; from < samples.length - 1 || (from === 0 && samples.length === 1); from += CHUNK) {
    const to = Math.min(from + CHUNK, samples.length - 1)
    const part = samples.slice(from, to + 1)
    const xs = part.map(([x]) => x)
    const zs = part.map(([, z]) => z)
    chunks.push({ from, to, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) })
  }
  return {
    samples,
    chunks,
    minX: Math.min(...chunks.map((chunk) => chunk.minX)),
    maxX: Math.max(...chunks.map((chunk) => chunk.maxX)),
    minZ: Math.min(...chunks.map((chunk) => chunk.minZ)),
    maxZ: Math.max(...chunks.map((chunk) => chunk.maxZ)),
  }
}

const lines = new WeakMap<readonly RoadPoint[], RoadLine>()

/** The curve of a road, calculated once for each points array. */
export function lineOf(points: RoadPoint[]): RoadLine {
  let line = lines.get(points)
  if (!line) lines.set(points, (line = roadLine(points)))
  return line
}

/** Metres from the first sample to each sample. Bridges and heights share these, so they are added up in one place. */
export function alongOf(samples: readonly Point[]): number[] {
  const along = [0]
  for (let i = 1; i < samples.length; i++) along.push(along[i - 1] + Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1]))
  return along
}

/** The line from `from` to `to` metres along it, cut exactly there. Nothing past an end of the line. */
export function partOf({ samples }: RoadLine, from: number, to: number): Point[] {
  const part: Point[] = []
  let start = 0
  for (let i = 1; i < samples.length && start < to; i++) {
    const [ax, az] = samples[i - 1], [bx, bz] = samples[i]
    const length = Math.hypot(bx - ax, bz - az)
    if (start + length > from) {
      const at = (metres: number): Point => {
        const t = length > 0 ? Math.min(Math.max((metres - start) / length, 0), 1) : 0
        return [ax + t * (bx - ax), az + t * (bz - az)]
      }
      if (!part.length) part.push(at(from))
      part.push(at(to))
    }
    start += length
  }
  return part
}

// turn 0 = along +X, turned as Three.js turns around y
export const turnFrom = (a: Point, b: Point) => Math.atan2(a[1] - b[1], b[0] - a[0])

/** The two ends of a road, each with the turn into the road and out of it. */
export function endsOf({ samples }: RoadLine): { at: Point; into: number; out: number }[] {
  const last = samples.length - 1
  if (last < 1) return []
  return [[0, 1], [last, last - 1]].map(([end, next]) => ({ at: samples[end], into: turnFrom(samples[end], samples[next]), out: turnFrom(samples[next], samples[end]) }))
}

/** How far along a to b the point nearest to p is: below 0 before a, above 1 after b. */
export function alongSegment([px, pz]: Point, [ax, az]: Point, [bx, bz]: Point): number {
  const length = (bx - ax) ** 2 + (bz - az) ** 2
  return length === 0 ? 0 : ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / length
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const t = Math.min(Math.max(alongSegment(p, a, b), 0), 1)
  return Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1]))
}

/** A move in parts of at most `most` metres: a search part by part does not look at the whole box around a long move. */
export function partsOf(from: Point, to: Point, most: number): [Point, Point][] {
  const parts = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / most))
  const between = (t: number): Point => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
  return Array.from({ length: parts }, (_, part) => [between(part / parts), between((part + 1) / parts)])
}

/** 0 inside the box. */
export function distanceToBox([x, z]: Point, { minX, maxX, minZ, maxZ }: Box): number {
  return Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ))
}

/** The distance to the middle line of the road, or `limit` if it is not nearer than that. With `flatEnds` nothing past an end of the road counts. */
export function distanceToRoad(p: Point, line: RoadLine, limit = Infinity, flatEnds = false): number {
  if (distanceToBox(p, line) >= limit) return limit
  const { samples, chunks } = line
  let nearest = limit
  let past = false
  for (const chunk of chunks) {
    if (distanceToBox(p, chunk) >= nearest) continue
    for (let i = chunk.from; i < chunk.to; i++) {
      const away = distanceToSegment(p, samples[i], samples[i + 1])
      if (away >= nearest) continue
      nearest = away
      const along = alongSegment(p, samples[i], samples[i + 1])
      past = (i === 0 && along < 0) || (i === samples.length - 2 && along > 1)
    }
  }
  return flatEnds && past ? limit : nearest
}
