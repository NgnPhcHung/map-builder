// The numbers of a road: its height with bridges and its band as triangles.
import { HOLES } from './assets.ts'
import { ROUND } from './bridges.ts'
import type { Bridge } from './bridges.ts'
import { alongOf, alongSegment, distanceToBox, distanceToSegment, lineOf } from './curve.ts'
import type { Point, RoadLine } from './curve.ts'
import type { Ground } from './ground.ts'
import { heightAt } from './heights.ts'
import { holeOnRoad } from './map-file.ts'
import type { Hole, Road } from './map-file.ts'

// position and colour: 3 numbers for each corner. flat and raised: 3 corner numbers for each triangle, counter-clockwise seen from outside
export type RoadMesh = { position: number[]; color: number[]; flat: number[]; raised: number[] }
export type Colour = readonly [number, number, number]

type Place = { at: Point; along: Point }
// left and right: the land at the two edges
type Section = Place & { metres: number; top: number; left: number; right: number }
export type Point3 = [number, number, number] // x, y, z

const DECK = 1.2 // metres, the thickness of a bridge: 5 m stay free under it
const PAINT_FROM = 3 // metres, a narrower road has no paint
const EDGE_NEAR = 0.23 // metres from the road edge to the near side of its line
const EDGE_FAR = 0.37
const MIDDLE = 0.075 // metres, half of the middle line
const DASH = 3 // metres of paint, then as many without

const measures = new WeakMap<readonly Point[], number[]>()

/** Metres to each sample, added up once for each line: a long road is asked for each metre. */
function metresOf(samples: readonly Point[]): number[] {
  let metres = measures.get(samples)
  if (!metres) measures.set(samples, (metres = alongOf(samples)))
  return metres
}

export const lengthOf = ({ points }: Road): number => {
  const metres = metresOf(lineOf(points).samples)
  return metres[metres.length - 1]
}

/** The place t of the way from a to b, and the direction from a to b. */
function between([ax, az]: Point, [bx, bz]: Point, t: number): Place {
  const length = Math.hypot(bx - ax, bz - az)
  return { at: [ax + t * (bx - ax), az + t * (bz - az)], along: [(bx - ax) / length, (bz - az) / length] }
}

/** The point `across` metres to the right of the place, at height y. */
const beside = ({ at: [x, z], along: [dx, dz] }: Place, across: number, y: number): Point3 => [x - dz * across, y, z + dx * across]

/** The point of the middle line and the unit direction there. Before and after the road: its ends. */
export function pointAt(road: Road, metres: number): Place {
  const { samples } = lineOf(road.points)
  const to = metresOf(samples)
  const length = to[to.length - 1]
  if (!(length > 0)) return { at: samples[0] ?? [0, 0], along: [1, 0] }
  const target = Math.min(Math.max(metres, 0), length)
  // The first sample past the target, or the first one at the end of the road: the segment before it has a length
  let low = 1
  let high = samples.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (to[middle] > target || to[middle] >= length) high = middle
    else low = middle + 1
  }
  return between(samples[low - 1], samples[low], (target - to[low - 1]) / (to[low] - to[low - 1]))
}

/** The nearest place of the middle line. Undefined if it is `limit` or more away, or past an end of the road. */
export function nearestOn(p: Point, line: RoadLine, limit: number): { metres: number; at: Point; along: Point } | undefined {
  if (distanceToBox(p, line) >= limit) return
  const { samples, chunks } = line
  const to = metresOf(samples)
  let nearest = limit
  let found: number | undefined
  for (const chunk of chunks) {
    if (distanceToBox(p, chunk) >= nearest) continue
    for (let i = chunk.from; i < chunk.to; i++) {
      // Two equal samples have no direction
      if (to[i + 1] === to[i]) continue
      const away = distanceToSegment(p, samples[i], samples[i + 1])
      if (away < nearest) [nearest, found] = [away, i]
    }
  }
  if (found === undefined) return
  const t = alongSegment(p, samples[found], samples[found + 1])
  if ((to[found] === 0 && t < 0) || (to[found + 1] === to[to.length - 1] && t > 1)) return
  const on = Math.min(Math.max(t, 0), 1)
  return { metres: to[found] + on * (to[found + 1] - to[found]), ...between(samples[found], samples[found + 1], on) }
}

/** The height a bridge adds `at` metres along its road. The formula is in the README, "Bridges". */
export function rampHeight(at: number, { from, to, ramp, height }: Bridge): number {
  const d = Math.min(at - (from - ramp), to + ramp - at) // metres from the nearer foot
  if (d <= 0) return 0
  if (d >= ramp) return height
  const g = height / (ramp - ROUND)
  if (d <= ROUND) return (g * d ** 2) / (2 * ROUND)
  if (d <= ramp - ROUND) return g * (d - ROUND / 2)
  return height - (g * (ramp - d) ** 2) / (2 * ROUND)
}

/** The height of the top of the road, with the land under it, its hills and its bridges. */
export function topAt(road: Road, bridges: readonly Bridge[], metres: number, ground: Ground): number {
  const top = ground.baseAt(road, metres) + heightAt(road.points, metres)
  // A bridge stands only where the land and the road are at 0, so the highest of these is the road. Beside its ramps a road can be below 0
  const ramps = bridges.filter((bridge) => bridge.road === road.id).map((bridge) => rampHeight(metres, bridge))
  return Math.max(top, ...ramps.filter((height) => height > 0))
}

// Heights of the same place from two calculations can differ in the last digits
const above = (top: number, land: number) => top - land > 1e-6

/** Metres of the cross-sections: every full one, the end of the road and the ends of the flat tops. Two at almost one place are one. */
const stationsOf = (length: number, bridges: readonly Bridge[]): number[] =>
  [...Array.from({ length: Math.ceil(length - 1e-6) }, (_, metre) => metre), length, ...bridges.flatMap(({ from, to }) => [from, to]).filter((at) => at > 0 && at < length)]
    .sort((a, b) => a - b)
    .filter((at, i, all) => i === 0 || at - all[i - 1] > 1e-6)

export function roadMesh(road: Road, bridges: readonly Bridge[], colours: { road: Colour; paint: Colour; side: Colour }, ground: Ground): RoadMesh {
  const mesh: RoadMesh = { position: [], color: [], flat: [], raised: [] }
  const length = lengthOf(road)
  const half = road.width / 2
  if (!(half > 0) || !(length > 0)) return mesh
  const own = bridges.filter((bridge) => bridge.road === road.id)

  // Corners counter-clockwise seen from outside
  const face = (into: number[], colour: Colour, corners: Point3[]) => {
    const first = mesh.position.length / 3
    // Number by number: a spread is slow, and a long road has 140,000 corners
    for (const [x, y, z] of corners) {
      mesh.position.push(x, y, z)
      mesh.color.push(colour[0], colour[1], colour[2])
    }
    into.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  // An upright face under the line from a to b, seen from the right of that way
  const upright = (a: Point3, b: Point3, aFoot: number, bFoot: number) => face(mesh.raised, colours.side, [[a[0], aFoot, a[2]], [b[0], bFoot, b[2]], b, a])
  // A wall across the road up to y. start: -half to face back, half to face ahead
  const wall = (section: Section, y: number, start: number, aFoot: number, bFoot: number) => upright(beside(section, start, y), beside(section, -start, y), aFoot, bFoot)
  const sectionAt = (metres: number): Section => {
    const place = pointAt(road, metres)
    const landAt = (across: number) => {
      const [x, , z] = beside(place, across, 0)
      return ground.landAt(x, z)
    }
    return { metres, top: topAt(road, own, metres, ground), left: landAt(-half), right: landAt(half), ...place }
  }

  const sections = stationsOf(length, own).map(sectionAt)

  // The borders of the strips from the left edge to the right one. On a painted road every second strip is paint:
  // 1 and 5 are the edge lines, 3 is the middle line, with its gaps
  const painted = road.surface === 'asphalt' && road.width >= PAINT_FROM
  const borders = painted ? [-half, -half + EDGE_NEAR, -half + EDGE_FAR, -MIDDLE, MIDDLE, half - EDGE_FAR, half - EDGE_NEAR, half] : [-half, half]

  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1], b = sections[i]
    const middle = (a.metres + b.metres) / 2
    const raised = [a, b].some(({ top, left, right }) => top !== 0 || left !== 0 || right !== 0)
    const isDash = Math.floor(middle / DASH) % 2 === 0
    borders.slice(1).forEach((right, strip) => {
      const left = borders[strip]
      const isPaint = strip % 2 === 1 && (strip !== 3 || isDash)
      face(raised ? mesh.raised : mesh.flat, isPaint ? colours.paint : colours.road, [beside(a, left, a.top), beside(a, right, a.top), beside(b, right, b.top), beside(b, left, b.top)])
    })
    if (!raised) continue
    const onDeck = own.some(({ from, to }) => middle > from && middle < to)
    if (onDeck) {
      upright(beside(a, half, a.top), beside(b, half, b.top), a.top - DECK, b.top - DECK)
      upright(beside(b, -half, b.top), beside(a, -half, a.top), b.top - DECK, a.top - DECK)
      face(mesh.raised, colours.side, [beside(a, -half, a.top - DECK), beside(b, -half, b.top - DECK), beside(b, half, b.top - DECK), beside(a, half, a.top - DECK)])
      continue
    }
    // A side goes from the land at its edge up to the road, where the road is above the land
    if (above(a.top, a.right) || above(b.top, b.right)) upright(beside(a, half, a.top), beside(b, half, b.top), Math.min(a.right, a.top), Math.min(b.right, b.top))
    if (above(a.top, a.left) || above(b.top, b.left)) upright(beside(b, -half, b.top), beside(a, -half, a.top), Math.min(b.left, b.top), Math.min(a.left, a.top))
  }

  const first = sections[0], last = sections[sections.length - 1]
  if (above(first.top, first.left) || above(first.top, first.right)) wall(first, first.top, -half, Math.min(first.left, first.top), Math.min(first.right, first.top))
  if (above(last.top, last.left) || above(last.top, last.right)) wall(last, last.top, half, Math.min(last.right, last.top), Math.min(last.left, last.top))
  // The ramps end at the free space under the deck; the land under a bridge is at 0
  for (const { from, to } of own) {
    const start = sectionAt(from), end = sectionAt(to)
    wall(start, start.top - DECK, half, 0, 0)
    wall(end, end.top - DECK, -half, 0, 0)
  }
  return mesh
}

/** The left and the right edge of the road, `lift` above it, at the same places as the corners of its mesh. */
export function edgesOf(road: Road, bridges: readonly Bridge[], lift: number, ground: Ground): Point3[][] {
  const length = lengthOf(road)
  const half = road.width / 2
  if (!(half > 0) || !(length > 0)) return []
  const own = bridges.filter((bridge) => bridge.road === road.id)
  const stations = stationsOf(length, own)
  return [-half, half].map((across) => stations.map((metres) => beside(pointAt(road, metres), across, topAt(road, own, metres, ground) + lift)))
}

/** The height of the road beside the place `at`. */
export const heightBeside = (road: Road, bridges: readonly Bridge[], at: Point, ground: Ground, line = lineOf(road.points)): number =>
  topAt(road, bridges, nearestOn(at, line, Infinity)?.metres ?? 0, ground)

/** The road that a hole lies on: the highest one that it is fully on. */
export function roadOfHole(hole: Hole, roads: readonly Road[], bridges: readonly Bridge[], ground: Ground): Road | undefined {
  const size = HOLES.get(hole.asset)
  if (!size) return
  let highest: { road: Road; top: number } | undefined
  for (const road of roads) {
    // A road of length 0 is not drawn
    if (!(lengthOf(road) > 0)) continue
    const line = lineOf(road.points)
    if (!holeOnRoad(hole, size, [{ half: road.width / 2, line }])) continue
    const top = heightBeside(road, bridges, [hole.x, hole.z], ground, line)
    // At the same height the later road wins: it is drawn over the earlier one
    if (!highest || top >= highest.top) highest = { road, top }
  }
  return highest?.road
}

/** The metres along its road for places of a hole. A place that is not beside the road has the metres of the middle of the hole. */
export function metresOfHole(hole: Hole, road: Road): (x: number, z: number) => number {
  const line = lineOf(road.points)
  // The hole is fully on the road, so every corner is inside its width. A limit keeps the search short
  const metresAt = (x: number, z: number, otherwise: number) => nearestOn([x, z], line, road.width)?.metres ?? otherwise
  const middle = metresAt(hole.x, hole.z, 0)
  return (x, z) => metresAt(x, z, middle)
}
