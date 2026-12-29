// The height of the land: the painted corners, and what the roads make of them. The game builds the same heights.
import type { Box, Point, RoadPoint } from './curve.ts'
import { flatArea } from './garage.ts'
import { hasHeights, heightAt, heightOf } from './heights.ts'
import type { Garage, LandCorner, MapFile, Road } from './map-file.ts'
import { gap, measureLine, nearest, placesOf } from './meetings.ts'
import type { Chunk, Measured } from './meetings.ts'
import { boxInArea } from './walls.ts'

export const LAND_STEP = 4 // metres between two corners

export const LAND_TILE = 8 // corners along a side of a tile, the part of the land that is calculated at once
const SIDE = LAND_TILE * LAND_STEP
const SMOOTH = 20 // metres to each side
const LEVEL = 10 // metres level on each side of a meeting
const BLEND = 40 // metres from the level part to the own height of the road
const BANK = 1.5 // metres along for 1 m up or down
const STEP_HEIGHT = 0.5 // metres between the heights that two roads allow at a corner, worth a warning

export type Ground = {
  isFlat: boolean // no painted land and no road that bends it: every height is 0
  paintedAt: (x: number, z: number) => number // the land before the roads
  landAt: (x: number, z: number) => number // the land that is seen
  cornerAt: (column: number, row: number) => number // the same at a corner
  corners: () => Iterable<LandCorner> // every corner that is not at 0
  // The heights in blocks, column by column from a first corner: a block that did not change is the same array
  tiles: () => Iterable<{ column: number; row: number; heights: Float64Array }>
  baseAt: (road: Road, metres: number) => number // the road without its point heights; 0 with "Own height"
  steps: { roads: [string, string]; at: Point; heights: [number, number] }[] // what two roads allow at a corner is more than 0.5 m apart
}

export const FLAT: Ground = { isFlat: true, paintedAt: () => 0, landAt: () => 0, cornerAt: () => 0, corners: () => [], tiles: () => [], baseAt: () => 0, steps: [] }

type Range = { lo: number; hi: number }

// grid: tenths of a metre, only painted corners. tiles: the heights painted in each tile, count: its painted corners
type Paint = Range & { underGarage: ReadonlySet<number>; grid: Map<number, number>; tiles: Map<number, Range & { count: number }> }

// A part of a road that follows the land with one height
type Level = { from: number; to: number; height: number }

// radius: of the level part beside the middle line. bounds: no height of a chunk is outside them; whole: of the road
type Way = { road: Measured; points: RoadPoint[]; id: string; own: boolean; radius: number; levels: Level[]; bounds: Map<Chunk, Range>; whole: Range }

type Step = Ground['steps'][number]

// A road at a corner. free: how far the land may be from the height there; height is calculated only when it is needed
type Near = { way: Way; order: number; away: number; free: number; at: number; range: Range; height?: number }

type Tile = { values: Float64Array; steps: Step[] }

type State = { land: LandCorner[] | undefined; roads: Road[]; garage: MapFile['garage']; paint: Paint; ways: Way[]; tiles: Map<number, Tile>; ground: Ground }

// -- Tiles --

const tileOf = (corner: number) => Math.floor(corner / LAND_TILE)

const FAR = 2 ** 22 // cells: more than 10,000 km of 4 m
/** One number for a cell. Exact: always below 2 ** 46. */
export const keyOf = (column: number, row: number) => (column + FAR) * 2 * FAR + row + FAR
export const columnOf = (key: number) => Math.floor(key / (2 * FAR)) - FAR
export const rowOf = (key: number) => (key % (2 * FAR)) - FAR

/** Each tile with a corner in the box, which is `by` metres wider on each side. */
function tilesIn({ minX, maxX, minZ, maxZ }: Box, by: number, each: (key: number) => void) {
  for (let column = Math.floor((minX - by) / SIDE); column <= Math.floor((maxX + by) / SIDE); column++) {
    for (let row = Math.floor((minZ - by) / SIDE); row <= Math.floor((maxZ + by) / SIDE); row++) each(keyOf(column, row))
  }
}

// -- Painted land --

const NONE: ReadonlySet<number> = new Set()
const flats = new WeakMap<Garage, ReadonlySet<number>>()
const TOUCH = 1e-6 // metres: a square that only touches the zone is not flat

/** The corners that the garage holds at 0: those of every square under its flat zone. The keys of `keyOf`. */
export function flatCorners(garage: Garage | undefined): ReadonlySet<number> {
  if (!garage) return NONE
  const known = flats.get(garage)
  if (known) return known
  const corners = new Set<number>()
  const area = flatArea(garage)
  for (let column = Math.floor(area.minX / LAND_STEP); column * LAND_STEP < area.maxX; column++) {
    for (let row = Math.floor(area.minZ / LAND_STEP); row * LAND_STEP < area.maxZ; row++) {
      const x = column * LAND_STEP, z = row * LAND_STEP
      if (!boxInArea(area, { minX: x + TOUCH, maxX: x + LAND_STEP - TOUCH, minZ: z + TOUCH, maxZ: z + LAND_STEP - TOUCH })) continue
      for (const [across, down] of [[0, 0], [1, 0], [0, 1], [1, 1]]) corners.add(keyOf(column + across, row + down))
    }
  }
  flats.set(garage, corners)
  return corners
}

const owns = new WeakMap<RoadPoint[], Map<Chunk, Range>>()

function paintOf(land: readonly LandCorner[], underGarage: ReadonlySet<number>): Paint {
  const paint: Paint = { underGarage, grid: new Map(), tiles: new Map(), lo: 0, hi: 0 }
  // The loops over all corners do not destructure them: that is slow for 100,000
  for (const corner of land) {
    const column = corner[0], row = corner[1], height = corner[2]
    const i = keyOf(column, row)
    if (underGarage.has(i)) continue
    const key = keyOf(tileOf(column), tileOf(row))
    const tile = paint.tiles.get(key) ?? { lo: height, hi: height, count: 0 }
    paint.tiles.set(key, tile)
    if (!paint.grid.get(i)) tile.count++
    paint.grid.set(i, Math.round(height * 10))
    tile.lo = Math.min(tile.lo, height)
    tile.hi = Math.max(tile.hi, height)
    paint.lo = Math.min(paint.lo, height)
    paint.hi = Math.max(paint.hi, height)
  }
  return paint
}

const paintAt = ({ grid }: Paint, column: number, row: number) => (grid.get(keyOf(column, row)) ?? 0) / 10

/** The height at x, z between the corners of its square: two triangles, cut from [column, row] to [column + 1, row + 1]. */
function onSquare(corner: (column: number, row: number) => number, x: number, z: number): number {
  const column = Math.floor(x / LAND_STEP), row = Math.floor(z / LAND_STEP)
  const u = x / LAND_STEP - column, v = z / LAND_STEP - row
  const first = corner(column, row), last = corner(column + 1, row + 1)
  if (u >= v) {
    const side = corner(column + 1, row)
    return first + u * (side - first) + v * (last - side)
  }
  const side = corner(column, row + 1)
  return first + v * (side - first) + u * (last - side)
}

// -- Roads --

/** The mean of the painted land at 41 places, up to 20 m to each side; at an end of the road the land there. */
function smoothed(paint: Paint, { line: { samples }, along, length }: Measured, s: number): number {
  if (paint.lo === 0 && paint.hi === 0) return 0
  const corner = (column: number, row: number) => paintAt(paint, column, row)
  const half = Math.max(Math.min(SMOOTH, s, length - s), 0)
  const steps = half > 0 ? 40 : 0
  let i = 0
  let high = along.length - 2
  while (i < high) {
    const middle = Math.ceil((i + high) / 2)
    if (along[middle] <= s - half) i = middle
    else high = middle - 1
  }
  let sum = 0
  for (let k = 0; k <= steps; k++) {
    const at = half > 0 ? s - half + (k * half) / 20 : s
    while (i < along.length - 2 && along[i + 1] < at) i++
    const part = along[i + 1] - along[i]
    const t = part > 0 ? Math.min(Math.max((at - along[i]) / part, 0), 1) : 0
    // Not destructured: that is slow here
    const a = samples[i], b = samples[i + 1]
    sum += onSquare(corner, a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
  }
  return sum / (steps + 1)
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t * t * (3 - 2 * t)

/** The height of a road that follows the land `s` metres along it, without the heights of its points. */
function baseOf(paint: Paint, { road, levels }: Way, s: number): number {
  let next = 0
  let high = levels.length
  while (next < high) {
    const middle = Math.floor((next + high) / 2)
    if (levels[middle].from <= s) next = middle + 1
    else high = middle
  }
  const before = levels[next - 1], after = levels[next]
  if (before && s <= before.to) return before.height
  if (before && after && after.from - before.to < 2 * BLEND) return mix(before.height, after.height, (s - before.to) / (after.from - before.to))
  const free = smoothed(paint, road, s)
  if (before && s - before.to < BLEND) return mix(before.height, free, (s - before.to) / BLEND)
  if (after && after.from - s < BLEND) return mix(after.height, free, (after.from - s) / BLEND)
  return free
}

/** Where the roads that follow the land are level: at each crossing, and where one ends on another road. */
function setLevels(paint: Paint, ways: Way[]) {
  // For each meeting its own height, if a road of "Own height" gives it, and the group of meetings that share one height
  const heights: number[] = []
  const owned: boolean[] = []
  const group: number[] = []
  const root = (meeting: number): number => (group[meeting] === meeting ? meeting : (group[meeting] = root(group[meeting])))
  const on: { at: number; meeting: number }[][] = ways.map(() => [])
  ways.forEach((second, j) => {
    for (let i = 0; i < j; i++) {
      const first = ways[i]
      if (first.own && second.own) continue
      for (const { at, there } of placesOf(first.road, second.road)) {
        const meeting = heights.length
        group.push(meeting)
        owned.push(first.own || second.own)
        heights.push(first.own ? heightAt(first.points, at) : second.own ? heightAt(second.points, there) : smoothed(paint, first.road, at))
        if (!first.own) on[i].push({ at, meeting })
        if (!second.own) on[j].push({ at: there, meeting })
      }
    }
  })
  // A closed ring goes on over its join: each meeting counts from the other end too
  const around = on.map((places, i) => {
    // At the same place (float numbers can differ by a hair) they stay as found: by the other road, in the order of the map
    places.sort((a, b) => (Math.abs(a.at - b.at) > 1e-6 ? a.at - b.at : 0))
    const { points, road } = ways[i]
    const [x, z] = points[0], end = points[points.length - 1]
    if (end[0] !== x || end[1] !== z) return places
    return [-road.length, 0, road.length].flatMap((turn) => places.map(({ at, meeting }) => ({ at: at + turn, meeting })))
  })
  // Level parts over each other have one height
  for (const places of around) {
    for (let k = 1; k < places.length; k++) if (places[k].at - places[k - 1].at <= 2 * LEVEL + 1e-9) group[root(places[k].meeting)] = root(places[k - 1].meeting)
  }
  // H of a group is that of its first meeting with a road of "Own height", else that of its first meeting.
  // "First": on the first road in the order of the map that has one, the nearest to its start, without the copies of a ring
  const shared = new Map<number, number>()
  const real = on.flat()
  for (const { meeting } of [...real.filter(({ meeting }) => owned[meeting]), ...real]) {
    if (!shared.has(root(meeting))) shared.set(root(meeting), heights[meeting])
  }
  ways.forEach((way, i) => {
    for (const { at, meeting } of around[i]) {
      const height = shared.get(root(meeting)) ?? heights[meeting]
      const last = way.levels.at(-1)
      if (last && at - LEVEL <= last.to + 1e-9) last.to = at + LEVEL
      else way.levels.push({ from: at - LEVEL, to: at + LEVEL, height })
    }
  })
}

const NOTHING: Range = { lo: Infinity, hi: -Infinity }
const span = (a: Range, b: Range): Range => ({ lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) })
const flat: Range = { lo: 0, hi: 0 }

/** Every point of a road is one of its samples, and between two points the height stays between theirs. */
function ownBounds({ along, chunks }: Measured, points: RoadPoint[]): Map<Chunk, Range> {
  const known = owns.get(points)
  if (known) return known
  const bounds = new Map(
    chunks.map((chunk) => {
      const heights = along.slice(chunk.from, chunk.to + 1).map((at) => heightAt(points, at))
      return [chunk, { lo: Math.min(...heights), hi: Math.max(...heights) }]
    }),
  )
  owns.set(points, bounds)
  return bounds
}

/** The lowest and the highest height a chunk of a road that follows the land can have: of the paint near it and of its level parts. */
function followBounds(paint: Paint, { along, chunks }: Measured, levels: Level[]): Map<Chunk, Range> {
  return new Map(
    chunks.map((chunk) => {
      let range = NOTHING
      for (const { from, to, height } of levels) {
        if (to >= along[chunk.from] - 2 * BLEND && from <= along[chunk.to] + 2 * BLEND) range = span(range, { lo: height, hi: height })
      }
      if (paint.lo === 0 && paint.hi === 0) return [chunk, span(range, flat)]
      tilesIn(chunk, SMOOTH + LAND_STEP, (key) => {
        const tile = paint.tiles.get(key)
        if (tile) range = span(range, tile)
        if (!tile || tile.count < LAND_TILE * LAND_TILE) range = span(range, flat)
      })
      return [chunk, range]
    }),
  )
}

function waysOf(paint: Paint, roads: readonly Road[]): Way[] {
  const ways = roads.flatMap(({ id, points, width, ownHeight }): Way[] => {
    const road = measureLine(points, width)
    if (!(road.length > 0)) return []
    const own = !!ownHeight
    return [{ road, points, id, own, radius: Math.max(9.5, road.half + 6), levels: [], bounds: new Map(), whole: flat }]
  })
  setLevels(paint, ways)
  for (const way of ways) {
    way.bounds = way.own ? ownBounds(way.road, way.points) : followBounds(paint, way.road, way.levels)
    way.whole = [...way.bounds.values()].reduce(span, NOTHING)
  }
  return ways
}

// -- Corners --

/** A chunk changes no corner farther than this from it, if the land there is from lo to hi. */
const reachOf = (radius: number, range: Range, lo: number, hi: number) => radius + BANK * Math.max(hi - range.lo, range.hi - lo, 0)

/** The roads that can change a corner of this tile. A corner moves towards their heights, so the heights to look at grow with the roads found. */
function roadsAt(ways: Way[], box: Box, painted: Range) {
  let { lo, hi } = painted
  for (;;) {
    const from = lo, to = hi
    const roads = ways.flatMap((way, order) => {
      if (gap(box, way.road.line) > reachOf(way.radius, way.whole, from, to)) return []
      // The reach within which this road can matter here
      let reach = -1
      for (const chunk of way.road.chunks) {
        const range = way.bounds.get(chunk) ?? flat
        const far = reachOf(way.radius, range, from, to)
        if (far <= reach || gap(box, chunk) > far) continue
        reach = far
        lo = Math.min(lo, range.lo)
        hi = Math.max(hi, range.hi)
      }
      if (reach < 0) return []
      // All chunks within that reach, so that the nearest place found is the nearest of the road
      return [{ way, order, reach, chunks: way.road.chunks.filter((chunk) => gap(box, chunk) <= reach) }]
    })
    if (lo === from && hi === to) return roads
  }
}

// The order in which roads limit a corner: the farthest past its level part first, then the farthest, then the first road of the map last
const byTurn = (a: Near, b: Near) => (Math.abs(a.free - b.free) > 1e-6 ? b.free - a.free : Math.abs(a.away - b.away) > 1e-6 ? b.away - a.away : b.order - a.order)

const heightHere = (paint: Paint, near: Near) => (near.height ??= near.way.own ? heightAt(near.way.points, near.at) : baseOf(paint, near.way, near.at))

const differ = ([first, second]: [number, number]) => Math.abs(first - second)

/** A step, if what two roads allow at this corner is more than STEP_HEIGHT apart. A tile keeps the largest one of each pair. */
function addStep(steps: Map<number, Step>, paint: Paint, one: Near, two: Near, at: Point) {
  const room = STEP_HEIGHT + one.free + two.free + 1e-9
  // The parts of the two roads here may not have heights that far apart, then the heights are not needed
  if (one.range.hi - two.range.lo <= room && two.range.hi - one.range.lo <= room) return
  const first = one.order < two.order ? one : two
  const second = first === one ? two : one
  const heights: [number, number] = [heightHere(paint, first), heightHere(paint, second)]
  if (differ(heights) <= room) return
  // A number of its own for each pair, for any number of roads. A search of a list is far too slow for many pairs
  const pair = (second.order * (second.order - 1)) / 2 + first.order
  const known = steps.get(pair)
  if (!known || differ(heights) > differ(known.heights)) steps.set(pair, { roads: [first.way.id, second.way.id], at, heights })
}

function tileAt(state: State, key: number): Tile {
  const known = state.tiles.get(key)
  if (known) return known
  const { paint } = state
  const minX = columnOf(key) * SIDE, minZ = rowOf(key) * SIDE
  const box = { minX, maxX: minX + SIDE - LAND_STEP, minZ, maxZ: minZ + SIDE - LAND_STEP }
  const painted = paint.tiles.get(key)
  const roads = roadsAt(state.ways, box, !painted ? flat : painted.count === LAND_TILE * LAND_TILE ? painted : span(painted, flat))

  const values = new Float64Array(LAND_TILE * LAND_TILE)
  const steps = new Map<number, Step>()
  // The segment of each road that was nearest to the corner before
  const guesses = roads.map(() => -1)
  for (let k = 0; k < LAND_TILE * LAND_TILE; k++) {
    const column = columnOf(key) * LAND_TILE + Math.floor(k / LAND_TILE), row = rowOf(key) * LAND_TILE + (k % LAND_TILE)
    // The garage wins over everything
    if (paint.underGarage.has(keyOf(column, row))) continue
    const spot: Point = [column * LAND_STEP, row * LAND_STEP]
    const near: Near[] = []
    for (let r = 0; r < roads.length; r++) {
      const { way, reach, chunks, order } = roads[r]
      const place = nearest(spot, way.road, chunks, reach, guesses[r])
      if (!place) continue
      guesses[r] = place.place
      near.push({ way, order, away: place.away, free: Math.max(place.away - way.radius, 0) / BANK, at: place.at, range: way.bounds.get(place.chunk) ?? flat })
    }
    // Each road limits the land in turn, so no bank cuts a level part
    near.sort(byTurn)
    let value = paintAt(paint, column, row)
    for (const road of near) {
      const { free, range } = road
      // Too far to change this corner, so the height of the road is not needed
      if (free > 0 && free >= Math.max(value - range.lo, range.hi - value)) continue
      const height = heightHere(paint, road)
      value = Math.min(Math.max(value, height - free), height + free)
    }
    values[k] = value

    for (let j = 1; j < near.length; j++) {
      for (let i = 0; i < j; i++) addStep(steps, paint, near[i], near[j], spot)
    }
  }
  const tile = { values, steps: [...steps.values()] }
  state.tiles.set(key, tile)
  return tile
}

/** The tiles with a corner that can be away from 0: the painted ones, and those where a road can move a corner from 0. */
function movedTiles({ paint, ways }: State): Set<number> {
  const keys = new Set(paint.tiles.keys())
  for (const way of ways) {
    for (const chunk of way.road.chunks) tilesIn(chunk, reachOf(way.radius, way.bounds.get(chunk) ?? flat, 0, 0), (key) => keys.add(key))
  }
  return keys
}

/** The tiles where a step can be: a road moves the land there, and two roads are near enough for their heights. */
function stepTiles(state: State): number[] {
  // No height of a road is outside these
  const { lo, hi } = state.ways.map(({ whole }) => whole).reduce(span, NOTHING)
  const first = new Map<number, Way>()
  const shared = new Set<number>()
  for (const way of state.ways) {
    for (const chunk of way.road.chunks) {
      const range = way.bounds.get(chunk) ?? flat
      // The most this part can differ from another road: the banks of a step have less than this between them
      const most = Math.max(hi - range.lo, range.hi - lo) - STEP_HEIGHT
      if (most <= 0) continue
      tilesIn(chunk, way.radius + BANK * most, (key) => {
        const known = first.get(key)
        if (!known) first.set(key, way)
        else if (known !== way) shared.add(key)
      })
    }
  }
  const moved = movedTiles(state)
  return [...shared].filter((key) => moved.has(key))
}

/** One step for each pair of roads, the one with the largest difference of the heights. */
function stepsOf(state: State): Step[] {
  const highest = new Map<string, Step>()
  for (const key of stepTiles(state)) {
    for (const step of tileAt(state, key).steps) {
      const name = JSON.stringify(step.roads)
      const known = highest.get(name)
      if (!known || differ(step.heights) > differ(known.heights)) highest.set(name, step)
    }
  }
  return [...highest.values()]
}

function groundFrom(state: Omit<State, 'ground'>): State {
  // By points, then id: roads can share one array of points, and a broken file can use one id twice
  const followers = new Map<RoadPoint[], Way[]>()
  for (const way of state.ways) {
    if (way.own) continue
    const known = followers.get(way.points)
    if (known) known.push(way)
    else followers.set(way.points, [way])
  }
  let steps: Ground['steps'] | undefined
  const corner = (column: number, row: number) => {
    const across = tileOf(column), down = tileOf(row)
    return tileAt(full, keyOf(across, down)).values[(column - across * LAND_TILE) * LAND_TILE + row - down * LAND_TILE]
  }
  const painted = (column: number, row: number) => paintAt(state.paint, column, row)
  const ground: Ground = {
    isFlat: false,
    paintedAt: (x, z) => onSquare(painted, x, z),
    landAt: (x, z) => onSquare(corner, x, z),
    cornerAt: corner,
    *corners() {
      // Everywhere else the painted land is 0, and no road reaches a corner to move it from there
      for (const key of movedTiles(full)) {
        const { values } = tileAt(full, key)
        for (let k = 0; k < values.length; k++) {
          if (Math.abs(values[k]) > 1e-9) yield [columnOf(key) * LAND_TILE + Math.floor(k / LAND_TILE), rowOf(key) * LAND_TILE + (k % LAND_TILE), values[k]]
        }
      }
    },
    *tiles() {
      for (const key of movedTiles(full)) yield { column: columnOf(key) * LAND_TILE, row: rowOf(key) * LAND_TILE, heights: tileAt(full, key).values }
    },
    baseAt: (road, metres) => {
      if (road.ownHeight) return 0
      // A copy of the road with other points is not the road of this ground
      const way = followers.get(road.points)?.find((known) => known.id === road.id)
      const measured = way?.road ?? measureLine(road.points, road.width)
      if (!(measured.length > 0)) return 0
      const s = Math.min(Math.max(metres, 0), measured.length)
      return way ? baseOf(state.paint, way, s) : smoothed(state.paint, measured, s)
    },
    get steps() {
      return (steps ??= stepsOf(full))
    },
  }
  const full: State = { ...state, ground }
  return full
}

// -- Changes --

/** The tiles that are not the same in the new ground, or undefined for all of them. */
function changed(old: State, next: Omit<State, 'ground' | 'tiles'>): Set<number> | undefined {
  const before = new Map(old.ways.map((way, i) => [way.points, { way, i }]))
  // Who wins at the same distance goes with the order of the roads
  const order = next.ways.flatMap(({ points }) => before.get(points)?.i ?? [])
  if (before.size < old.ways.length || new Set(next.ways.map(({ points }) => points)).size < next.ways.length || order.some((i, k) => i < order[k - 1])) return

  // No corner of either ground is outside these
  const { lo, hi } = [old, next].flatMap(({ paint, ways }) => [paint, ...ways.flatMap(({ bounds }) => [...bounds.values()])]).reduce(span, flat)
  const dirty = new Set<number>()
  // A corner that the garage takes or gives back changes its height, also without painted land
  for (const [one, other] of [[old.paint, next.paint], [next.paint, old.paint]]) {
    for (const key of one.underGarage) if (!other.underGarage.has(key)) dirty.add(keyOf(tileOf(columnOf(key)), tileOf(rowOf(key))))
  }
  const painted = new Set<number>()
  if (old.paint !== next.paint) {
    for (const land of [old.land, next.land]) {
      for (const corner of land ?? []) if (paintAt(old.paint, corner[0], corner[1]) !== paintAt(next.paint, corner[0], corner[1])) painted.add(keyOf(tileOf(corner[0]), tileOf(corner[1])))
    }
  }
  for (const key of painted) dirty.add(key)

  const mark = (way: Way, chunk: Chunk) => tilesIn(chunk, reachOf(way.radius, way.bounds.get(chunk) ?? flat, lo, hi), (key) => dirty.add(key))
  const markAll = (way: Way) => {
    for (const chunk of way.road.chunks) mark(way, chunk)
  }
  const gone = new Set(old.ways)
  for (const way of next.ways) {
    const was = before.get(way.points)?.way
    // The id too: a tile keeps the ids of its steps
    if (!was || was.id !== way.id || was.own !== way.own || was.radius !== way.radius) {
      markAll(way)
      continue
    }
    gone.delete(was)
    if (way.own) continue
    const written = (levels: Level[]) => new Set(levels.map(({ from, to, height }) => `${from} ${to} ${height}`))
    const now = written(way.levels), then = written(was.levels)
    const moved = [...way.levels.filter(({ from, to, height }) => !then.has(`${from} ${to} ${height}`)), ...was.levels.filter(({ from, to, height }) => !now.has(`${from} ${to} ${height}`))]
    const { along, chunks } = way.road
    for (const chunk of chunks) {
      let isDirty = moved.some(({ from, to }) => along[chunk.to] >= from - 2 * BLEND && along[chunk.from] <= to + 2 * BLEND)
      if (!isDirty && painted.size) tilesIn(chunk, SMOOTH + LAND_STEP, (key) => (isDirty ||= painted.has(key)))
      if (!isDirty) continue
      mark(way, chunk)
      mark(was, chunk)
    }
  }
  for (const way of gone) markAll(way)
  return dirty
}

let last: State | undefined

/** Keeps the last answer, and works out again only what is near a change. The keys are `land`, `roads` and `garage`. */
export function groundOf({ roads, garage, land }: Pick<MapFile, 'roads' | 'garage' | 'land'>): Ground {
  if (last && last.land === land && last.roads === roads && last.garage === garage) return last.ground
  if (!land?.length && !roads.some((road) => road.ownHeight && hasHeights(road.points))) {
    last = undefined
    return FLAT
  }
  const underGarage = flatCorners(garage)
  const paint = last && last.land === land && last.paint.underGarage === underGarage ? last.paint : paintOf(land ?? [], underGarage)
  const ways = waysOf(paint, roads)
  const next = { land, roads, garage, paint, ways }
  const dirty = last && changed(last, next)
  const tiles = new Map(dirty ? last?.tiles : [])
  for (const key of dirty ?? []) tiles.delete(key)
  last = groundFrom({ ...next, tiles })
  return last.ground
}
