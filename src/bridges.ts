import { alongOf, alongSegment, distanceToBox, distanceToSegment, lineOf } from './curve.ts'
import type { Box, Point, RoadLine, RoadPoint } from './curve.ts'
import { heightAt, raisedOf } from './heights.ts'
import type { Road } from './map-file.ts'

export type Bridge = { road: string; from: number; to: number; ramp: number; height: number }

export const HEIGHT = 6.2 // metres, the top of the road above the ground
export const SLOPE = 0.08
export const ROUND = 32 // metres, the rounding at the foot and at the top

const RAMP = HEIGHT / SLOPE + ROUND
const STEP = 0.5 // metres, the shortest step of a walk along a road
const PIECE = 8 // segments in one small box
const GROUP = 32 // chunks in one large box, for roads of many kilometres
const BESIDE = 0.1 // metres, a short way to one side of a place
export const UNEVEN = 0.1 // metres, two roads that meet may differ by this much in height
const MOST = 100 // places with different heights: more warnings help nobody, and the work grows with their square

type Warning = { id: string; message: string }

// from and to are sample numbers
type Span = Box & { from: number; to: number }

type Chunk = Span & { pieces: Span[] }

// along: metres from the first point to each sample
type Index = { along: number[]; chunks: Chunk[]; groups: (Box & { chunks: Chunk[] })[] }

// raised: the parts with a height above 0, in metres along the road
type Measured = Index & { id: string; asphalt: boolean; half: number; line: RoadLine; length: number; points: RoadPoint[]; raised: { from: number; to: number }[] }

// from and to: metres along the road
type Part = { road: Measured; from: number; to: number }

type Top = { from: number; to: number; under: string }

// i and j are the segments that meet; at and there are metres along the two roads
type Meeting = { at: number; there: number; i: number; j: number }

// The small addition keeps 129.3999999 at 129.4
const down = (metres: number) => Math.floor(metres * 100 + 1e-4) / 100
const up = (metres: number) => Math.ceil(metres * 100 - 1e-4) / 100

const boxOf = (points: Point[]): Box => ({
  minX: Math.min(...points.map(([x]) => x)),
  maxX: Math.max(...points.map(([x]) => x)),
  minZ: Math.min(...points.map(([, z]) => z)),
  maxZ: Math.max(...points.map(([, z]) => z)),
})

const gap = (a: Box, b: Box) => Math.hypot(Math.max(a.minX - b.maxX, b.minX - a.maxX, 0), Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ, 0))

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

function measure({ id, surface, width, points }: Road): Measured {
  const line = lineOf(points)
  const index = indexOf(line)
  return { ...index, id, asphalt: surface === 'asphalt', half: width > 0 ? width / 2 : 0, line, length: index.along[index.along.length - 1], points, raised: raisedOf(points) }
}

/** The place `at` metres along the road. */
function pointAt({ line: { samples }, along }: Measured, at: number): Point {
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

/** As distanceToRoad, but with the small boxes too: the walks along a road ask very often. */
function distance(p: Point, { line, groups }: Measured, limit: number): number {
  let nearest = limit
  if (distanceToBox(p, line) >= nearest) return nearest
  for (const group of groups) {
    if (distanceToBox(p, group) >= nearest) continue
    for (const chunk of group.chunks) {
      if (distanceToBox(p, chunk) >= nearest) continue
      for (const piece of chunk.pieces) {
        if (distanceToBox(p, piece) >= nearest) continue
        for (let i = piece.from; i < piece.to; i++) nearest = Math.min(nearest, distanceToSegment(p, line.samples[i], line.samples[i + 1]))
      }
    }
  }
  return nearest
}

/** Walks from `start` to `end` to the first place farther than `reach` from `other`. `near` is the place looked at before it. */
function leave(road: Measured, other: Measured, reach: number, start: number, end: number): { near: number; far: number } | undefined {
  for (let at = start, near = start; ; ) {
    const away = distance(pointAt(road, at), other, reach + STEP)
    if (away > reach) return { near, far: at }
    if (at === end) return
    near = at
    // The distance changes at most as much as the way along the road, so a long step misses nothing
    const step = Math.max(reach - away, STEP)
    at = end > start ? Math.min(at + step, end) : Math.max(at - step, end)
  }
}

/** Tells for a place on `road` whether the road goes on past the other one, before the place and after it. */
function goesPast(road: Measured, other: Measured): ((at: number) => boolean) | undefined {
  const first = leave(road, other, other.half, 0, road.length)
  const last = first && leave(road, other, other.half, road.length, 0)
  return last && ((at) => first.far < at && at < last.far)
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
function meetings(upper: Measured, lower: Measured): Meeting[] {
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

/** A road that only touches the line through a and b is on the same side of it before and after. */
function changesSide(road: Measured, at: number, a: Point, b: Point): boolean {
  const side = ([x, z]: Point) => (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])
  return side(pointAt(road, at - BESIDE)) * side(pointAt(road, at + BESIDE)) < 0
}

/** The end of the flat top on the way from the crossing to `end`. */
function topEnd(upper: Measured, lower: Measured, reach: number, crossing: number, end: number): number {
  const left = leave(upper, lower, reach, crossing, end)
  if (!left) return end
  let { near, far } = left
  const over = (at: number) => distance(pointAt(upper, at), lower, reach + STEP) - reach
  while (Math.abs(far - near) > 0.001) {
    const middle = (near + far) / 2
    if (over(middle) > 0) far = middle
    else near = middle
  }
  // Over 1 mm the distance is as good as a straight line
  const inside = over(near), outside = over(far)
  return outside > inside ? near - (inside * (far - near)) / (outside - inside) : far
}

/** The flat tops of `upper` over its crossings with `lower`. */
function findTops(upper: Measured, lower: Measured): Top[] {
  if (gap(upper.line, lower.line) > 0) return []
  // Asked first: it is quick for roads side by side, which can have very many meetings
  const upperPast = goesPast(upper, lower)
  const lowerPast = upperPast && goesPast(lower, upper)
  if (!upperPast || !lowerPast) return []

  const reach = upper.half + lower.half
  const tops: Top[] = []
  let done = -1 // metres: the road up to here is on a flat top already
  for (const { at, there, i, j } of meetings(upper, lower)) {
    if (at <= done || !upperPast(at) || !lowerPast(there)) continue
    if (!changesSide(upper, at, lower.line.samples[j], lower.line.samples[j + 1]) || !changesSide(lower, there, upper.line.samples[i], upper.line.samples[i + 1])) continue
    done = topEnd(upper, lower, reach, at, upper.length)
    tops.push({ from: down(topEnd(upper, lower, reach, at, 0)), to: up(done), under: lower.id })
  }
  return tops
}

// The editor checks after every change, and a change leaves most lines as they were
/** `find`, calculated once for each two lines and widths. A line has one array of points, so its heights stay too. */
function perPair<T>(find: (first: Measured, second: Measured) => T) {
  const known = new WeakMap<RoadLine, WeakMap<RoadLine, { halves: [number, number]; found: T }>>()
  return (first: Measured, second: Measured): T => {
    let pairs = known.get(first.line)
    if (!pairs) known.set(first.line, (pairs = new WeakMap()))
    let pair = pairs.get(second.line)
    if (pair?.halves[0] !== first.half || pair.halves[1] !== second.half) pairs.set(second.line, (pair = { halves: [first.half, second.half], found: find(first, second) }))
    return pair.found
  }
}

const topsOf = perPair(findTops)

// The id of a road can change while its line stays
const flatTops = (upper: Measured, lower: Measured): Top[] => topsOf(upper, lower).map((top) => ({ ...top, under: lower.id }))

/** Flat tops with no room for two ramps between them become one. */
function joined(tops: Top[]): Top[] {
  const result: Top[] = []
  for (const top of tops.toSorted((a, b) => a.from - b.from)) {
    const last = result.at(-1)
    if (last && top.from - last.to < 2 * RAMP) result[result.length - 1] = { ...last, to: Math.max(last.to, top.to) }
    else result.push(top)
  }
  return result
}

/** Whether a sample of part a is within `reach` of part b. `counts` can leave out segments of b by their place. */
function comesNear(a: Part, b: Part, reach: number, counts?: (at: number, start: number, end: number) => boolean): boolean {
  if (gap(a.road.line, b.road.line) > reach) return false
  const { samples } = a.road.line
  const inPart = (span: Span, { road, from, to }: Part) => road.along[span.to] >= from && road.along[span.from] <= to
  for (const own of a.road.chunks) {
    if (!inPart(own, a) || gap(own, b.road.line) > reach) continue
    for (const chunk of b.road.chunks) {
      if (!inPart(chunk, b) || gap(own, chunk) > reach) continue
      for (const piece of chunk.pieces) {
        if (!inPart(piece, b) || gap(own, piece) > reach) continue
        for (let i = own.from; i <= own.to; i++) {
          const at = a.road.along[i]
          if (at < a.from || at > a.to || distanceToBox(samples[i], piece) > reach) continue
          for (let j = piece.from; j < piece.to; j++) {
            const start = b.road.along[j], end = b.road.along[j + 1]
            if (end < b.from || start > b.to || (counts && !counts(at, start, end))) continue
            if (distanceToSegment(samples[i], b.road.line.samples[j], b.road.line.samples[j + 1]) <= reach) return true
          }
        }
      }
    }
  }
  return false
}

const whole = (road: Measured): Part => ({ road, from: 0, to: road.length })

/** Why there can be no bridge with this flat top. */
function refusal(upper: Measured, { from, to, under }: Top, roads: Measured[], accepted: Part[]): string | undefined {
  if (from < RAMP || to + RAMP > upper.length) return `too short for a bridge over road ${under}: needs about ${Math.round(2 * RAMP + to - from)} m, with the crossing in the middle`

  const raised = { road: upper, from: from - RAMP, to: to + RAMP }
  const ramps = [{ ...raised, to: from - BESIDE }, { ...raised, from: to + BESIDE }]
  const blocker = roads.find((other) => other !== upper && ramps.some((ramp) => comesNear(ramp, whole(other), upper.half + other.half)))
  if (blocker) return `road ${blocker.id} touches a ramp of the bridge over road ${under}`

  // A road at the flat top that does not cross there, or ends on it, would have its junction left on the ground below
  const deck = { road: upper, from, to }
  const goesUnder = (other: Measured) => flatTops(upper, other).some((top) => top.from < to && top.to > from)
  const endsOnTop = (other: Measured) => [0, other.length].some((at) => comesNear({ road: other, from: at, to: at }, deck, upper.half))
  const cut = roads.find((other) => other !== upper && comesNear(deck, whole(other), upper.half + other.half) && (!goesUnder(other) || endsOnTop(other)))
  if (cut) return goesUnder(cut) ? `road ${cut.id} ends on the bridge of road ${upper.id}` : `road ${cut.id} touches the bridge over road ${under} and does not go under it`

  // A bridge is only built on flat ground. After the checks above, only a road that goes under is still near
  const high = upper.raised.some((part) => part.from < raised.to && part.to > raised.from) ||
    roads.some((other) => other !== upper && other.raised.some((part) => comesNear({ road: other, ...part }, raised, upper.half + other.half)))
  if (high) return `no bridge over road ${under}: both roads must be at height 0 there`

  // Bridges of the same road are compared below, where its neighbouring parts do not count
  const bridged = accepted.find((other) => other.road !== upper && comesNear(raised, other, upper.half + other.road.half))
  if (bridged) return `no bridge over a bridge: the bridge over road ${under} would touch the bridge of road ${bridged.road.id}`

  // The road beside the raised part is always within one width of it. A place is another part only if the road
  // between them is longer than half a circle one width across: then the road has come back.
  const width = 2 * upper.half
  const apart = (Math.PI / 2) * width
  if (comesNear(raised, whole(upper), width, (at, start, end) => start - at > apart || at - end > apart)) return `the road comes back to its own bridge over road ${under}`
}

/** The metres along `road` of its place nearest to p, if it is within `reach`. */
function placeNear(p: Point, { line, chunks, along }: Measured, reach: number): number | undefined {
  if (distanceToBox(p, line) > reach) return
  let nearest = reach
  let place: number | undefined
  for (const chunk of chunks) {
    if (distanceToBox(p, chunk) > nearest) continue
    for (let i = chunk.from; i < chunk.to; i++) {
      const a = line.samples[i], b = line.samples[i + 1]
      const away = distanceToSegment(p, a, b)
      if (away > nearest) continue
      nearest = away
      place = along[i] + Math.min(Math.max(alongSegment(p, a, b), 0), 1) * (along[i + 1] - along[i])
    }
  }
  return place
}

// Where the middle lines of two roads meet at different heights. mine: the height of the first road, theirs: of the second
type Mismatch = { spot: Point; mine: number; theirs: number }

const isNear = ([x, z]: Point, places: readonly Point[], reach: number) => places.some(([px, pz]) => Math.hypot(px - x, pz - z) <= reach)

/** The places where two roads cross, or one ends on the other, at different heights. */
function findMismatches(first: Measured, second: Measured): Mismatch[] {
  const reach = first.half + second.half
  if (gap(first.line, second.line) > reach) return []
  // at: metres along the first road, there: along the second
  const places = [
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
  const found: Mismatch[] = []
  for (const { at, there } of places) {
    const mine = heightAt(first.points, at), theirs = heightAt(second.points, there)
    if (Math.abs(mine - theirs) <= UNEVEN + 1e-9) continue
    const spot = pointAt(first, at)
    if (found.some((other) => Math.hypot(other.spot[0] - spot[0], other.spot[1] - spot[1]) <= reach)) continue
    found.push({ spot, mine, theirs })
    if (found.length === MOST) break
  }
  return found
}

const mismatchesOf = perPair(findMismatches)

/** One warning for each place. `warned` holds the places that have one. */
function uneven(first: Measured, second: Measured, warned: Point[]): Warning[] {
  return mismatchesOf(first, second).flatMap(({ spot, mine, theirs }) => {
    if (warned.length === MOST || isNear(spot, warned, first.half + second.half)) return []
    warned.push(spot)
    const [high, low] = [{ id: first.id, height: mine }, { id: second.id, height: theirs }].toSorted((a, b) => b.height - a.height)
    const metres = (height: number) => Math.round(height * 100) / 100
    return [{ id: high.id, message: `road ${high.id} is at ${metres(high.height)} m and road ${low.id} at ${metres(low.height)} m where they meet` }]
  })
}

/** The bridges of the roads. A road later in the list goes over. */
export function bridgesOf(roads: readonly Road[]): { bridges: Bridge[]; warnings: Warning[] } {
  // A road without length is not there to cross or touch
  const measured = roads.map(measure).filter(({ length }) => length > 0)
  const bridges: Bridge[] = []
  const warnings: Warning[] = []
  const accepted: Part[] = []
  measured.forEach((upper, index) => {
    if (!upper.asphalt) return
    const tops = measured.slice(0, index).filter(({ asphalt }) => asphalt).flatMap((lower) => flatTops(upper, lower))
    for (const top of joined(tops)) {
      const message = refusal(upper, top, measured, accepted)
      if (message) {
        warnings.push({ id: upper.id, message })
        continue
      }
      const { from, to } = top
      bridges.push({ road: upper.id, from, to, ramp: RAMP, height: HEIGHT })
      accepted.push({ road: upper, from: from - RAMP, to: to + RAMP })
    }
  })
  // Two flat roads cannot differ, so a map without heights does nothing here
  const warned: Point[] = []
  measured.forEach((second, index) => {
    for (const first of measured.slice(0, index)) if (warned.length < MOST && (first.raised.length || second.raised.length)) warnings.push(...uneven(first, second, warned))
  })
  return { bridges, warnings }
}
