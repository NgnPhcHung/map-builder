import { distanceToBox, distanceToSegment } from './curve.ts'
import type { Point, RoadPoint } from './curve.ts'
import { heightAt, raisedOf } from './heights.ts'
import type { MapFile, Road } from './map-file.ts'
import { groundOf } from './ground.ts'
import type { Ground } from './ground.ts'
import { gap, measureLine, meetings, perPair, placesOf, pointAt } from './meetings.ts'
import type { Measured as Line, Span } from './meetings.ts'

export type Bridge = { road: string; from: number; to: number; ramp: number; height: number }

export const HEIGHT = 6.2 // metres, the top of the road above the ground
export const SLOPE = 0.08
export const ROUND = 32 // metres, the rounding at the foot and at the top

const RAMP = HEIGHT / SLOPE + ROUND
const STEP = 0.5 // metres, the shortest step of a walk along a road
const BESIDE = 0.1 // metres, a short way to one side of a place
export const UNEVEN = 0.1 // metres, two roads that meet may differ by this much in height
const MOST = 100 // places with different heights: more warnings help nobody, and the work grows with their square

type Warning = { id: string; message: string }

// raised: the parts with a point height that is not 0, in metres along the road. source: the road of the map, for the land under it
type Measured = Line & { id: string; asphalt: boolean; points: RoadPoint[]; source: Road; raised: { from: number; to: number }[] }

// from and to: metres along the road
type Part = { road: Measured; from: number; to: number }

type Top = { from: number; to: number; under: string }

// The small addition keeps 129.3999999 at 129.4
const down = (metres: number) => Math.floor(metres * 100 + 1e-4) / 100
const up = (metres: number) => Math.ceil(metres * 100 - 1e-4) / 100

function measure(source: Road): Measured {
  const { id, surface, width, points } = source
  return { ...measureLine(points, width), id, asphalt: surface === 'asphalt', points, source, raised: raisedOf(points) }
}

// Sums of zeros and of equal heights can be a hair off
const isZero = (height: number) => Math.abs(height) <= 1e-9

/** Whether the land is not at 0 under the middle line or an edge of the road, somewhere from `from` to `to`: looked at every metre. */
function onLand(road: Measured, from: number, to: number, ground: Ground): boolean {
  for (let at = from; ; at = Math.min(at + 1, to)) {
    const [x, z] = pointAt(road, at), [ax, az] = pointAt(road, at - BESIDE), [bx, bz] = pointAt(road, at + BESIDE)
    const out = road.half / (Math.hypot(bx - ax, bz - az) || 1)
    const dx = (az - bz) * out, dz = (bx - ax) * out
    if (!isZero(ground.landAt(x, z)) || !isZero(ground.landAt(x + dx, z + dz)) || !isZero(ground.landAt(x - dx, z - dz))) return true
    if (at === to) return false
  }
}

/** The parts of a road that the land lifts or sinks, in metres along it: looked at every metre. */
function liftedOf(road: Measured, ground: Ground): { from: number; to: number }[] {
  const parts: { from: number; to: number }[] = []
  for (let at = 0; ; at = Math.min(at + 1, road.length)) {
    if (!isZero(ground.baseAt(road.source, at))) {
      const last = parts.at(-1)
      if (last && last.to >= at - 1) last.to = at + 1
      else parts.push({ from: at - 1, to: at + 1 })
    }
    if (at === road.length) return parts
  }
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
function refusal(upper: Measured, { from, to, under }: Top, roads: Measured[], accepted: Part[], ground: Ground): string | undefined {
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
  const lifted = (other: Measured) => gap(upper.line, other.line) <= upper.half + other.half &&
    liftedOf(other, ground).some((part) => comesNear({ road: other, ...part }, raised, upper.half + other.half))
  if (!ground.isFlat && (onLand(upper, raised.from, raised.to, ground) || roads.some((other) => other !== upper && lifted(other)))) return `no bridge over road ${under}: the land must be at 0 there`

  // Bridges of the same road are compared below, where its neighbouring parts do not count
  const bridged = accepted.find((other) => other.road !== upper && comesNear(raised, other, upper.half + other.road.half))
  if (bridged) return `no bridge over a bridge: the bridge over road ${under} would touch the bridge of road ${bridged.road.id}`

  // The road beside the raised part is always within one width of it. A place is another part only if the road
  // between them is longer than half a circle one width across: then the road has come back.
  const width = 2 * upper.half
  const apart = (Math.PI / 2) * width
  if (comesNear(raised, whole(upper), width, (at, start, end) => start - at > apart || at - end > apart)) return `the road comes back to its own bridge over road ${under}`
}

// Where the middle lines of two roads meet at different heights. mine: the height of the first road, theirs: of the second
type Mismatch = { spot: Point; mine: number; theirs: number }

const isNear = ([x, z]: Point, places: readonly Point[], reach: number) => places.some(([px, pz]) => Math.hypot(px - x, pz - z) <= reach)

const wholeAt = (road: Measured, at: number, ground: Ground) => ground.baseAt(road.source, at) + heightAt(road.points, at)

/** The places where two roads cross, or one ends on the other, at different heights. The places are kept for each pair; the heights change with the land. */
function findMismatches(first: Measured, second: Measured, ground: Ground): Mismatch[] {
  const reach = first.half + second.half
  const places = placesOf(first, second)
  const found: Mismatch[] = []
  for (const { at, there } of places) {
    const mine = wholeAt(first, at, ground), theirs = wholeAt(second, there, ground)
    if (Math.abs(mine - theirs) <= UNEVEN + 1e-9) continue
    const spot = pointAt(first, at)
    if (found.some((other) => Math.hypot(other.spot[0] - spot[0], other.spot[1] - spot[1]) <= reach)) continue
    found.push({ spot, mine, theirs })
    if (found.length === MOST) break
  }
  return found
}

/** One warning for each place. `warned` holds the places that have one. */
function uneven(first: Measured, second: Measured, warned: Point[], ground: Ground): Warning[] {
  return findMismatches(first, second, ground).flatMap(({ spot, mine, theirs }) => {
    if (warned.length === MOST || isNear(spot, warned, first.half + second.half)) return []
    warned.push(spot)
    const [high, low] = [{ id: first.id, height: mine }, { id: second.id, height: theirs }].toSorted((a, b) => b.height - a.height)
    const metres = (height: number) => Math.round(height * 100) / 100
    return [{ id: high.id, message: `road ${high.id} is at ${metres(high.height)} m and road ${low.id} at ${metres(low.height)} m where they meet` }]
  })
}

/** The bridges of the roads. A road later in the list goes over. */
export function bridgesOf(map: Pick<MapFile, 'roads' | 'garage' | 'land'>): { bridges: Bridge[]; warnings: Warning[] } {
  const ground = groundOf(map)
  // A road without length is not there to cross or touch
  const measured = map.roads.map(measure).filter(({ length }) => length > 0)
  const bridges: Bridge[] = []
  const warnings: Warning[] = []
  const accepted: Part[] = []
  measured.forEach((upper, index) => {
    if (!upper.asphalt) return
    const tops = measured.slice(0, index).filter(({ asphalt }) => asphalt).flatMap((lower) => flatTops(upper, lower))
    for (const top of joined(tops)) {
      const message = refusal(upper, top, measured, accepted, ground)
      if (message) {
        warnings.push({ id: upper.id, message })
        continue
      }
      const { from, to } = top
      bridges.push({ road: upper.id, from, to, ramp: RAMP, height: HEIGHT })
      accepted.push({ road: upper, from: from - RAMP, to: to + RAMP })
    }
  })
  // Two roads at height 0 cannot differ, so a map without heights and land does nothing here
  const warned: Point[] = []
  measured.forEach((second, index) => {
    for (const first of measured.slice(0, index)) if (warned.length < MOST && (!ground.isFlat || first.raised.length || second.raised.length)) warnings.push(...uneven(first, second, warned, ground))
  })
  return { bridges, warnings }
}
