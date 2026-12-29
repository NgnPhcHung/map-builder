import { ASSETS, GRASS, GRASS_SIZE, HOLES, WALL_KINDS } from './assets.ts'
import { alongOf, distanceToBox, distanceToRoad, distanceToSegment, endsOf, lineOf } from './curve.ts'
import type { Box, Point, RoadLine, RoadPoint } from './curve.ts'
import { groundOf, LAND_STEP } from './ground.ts'
import type { Ground } from './ground.ts'
import { climbOf, heightAt, heightOf, percentOf, takeOffOf, withHeight } from './heights.ts'
import { areaOf, boxInArea, circleInArea, distanceToShape, piecesOf, placesOf, roadInArea } from './walls.ts'
import type { Area } from './walls.ts'

export type Gate = { id: string; x: number; z: number; height: number; turn: number; width: number }
export const SURFACES = ['asphalt', 'dirt', 'sand', 'wet'] as const
export type Road = { id: string; surface: (typeof SURFACES)[number]; width: number; points: RoadPoint[]; ownHeight?: true } // no ownHeight: the road follows the land
export type MapObject = { id: string; asset: string; x: number; z: number; turn: number; scale: number; seed: number }
export type Wall = { id: string; asset: string; x: number; z: number; turn: number; pieces: string[] } // x, z, turn: the start of the first piece
export type Hole = { id: string; asset: string; x: number; z: number; turn: number }
export type GrassSquare = [column: number, row: number, turn: number] // turn: quarter turns, 0 to 3
export type Grass = { asset: string; plates: GrassSquare[] }
export type LandCorner = [column: number, row: number, height: number] // on the grid of LAND_STEP
export type MapFile = { version: 1; id: string; gates: Gate[]; roads: Road[]; objects: MapObject[]; walls: Wall[]; holes: Hole[]; grass?: Grass[]; land?: LandCorner[] } // no grass, no land: no field

export type Problem = { level: 'error' | 'warning'; id?: string; message: string }

// Files come from outside: these keep the checks fast
export const LIMITS = {
  gates: 10,
  roads: 100,
  objects: 10000,
  walls: 200,
  holes: 1000,
  grass: 20000, // squares of all plate names
  land: 100000, // corners
  roadPoints: 500, // in one road
  allPoints: 5000, // in all roads
  length: 50000, // metres, all straight lines between points of all roads
  wallPieces: 100, // in one wall
  allPieces: 2000, // in all walls
  coordinate: 2000, // metres from 0
  width: 50,
  height: 100, // of a road point; up and down for land and for a road with "Own height"
}

export const HOUSE: Box = { minX: 0.95, maxX: 15.05, minZ: 13.2, maxZ: 29.5 }
export const KEEP_FREE: Box = { minX: 1, maxX: 15, minZ: 8, maxZ: 13.2 }

const AT_END = 1 // metres: a gate this near a road end must point the right way
const MAX_SLOPE: Record<Road['surface'], number> = { asphalt: 12, dirt: 18, sand: 18, wet: 18 } // percent
const TOP_SPEED = 161 // km/h, of the bike

// The search for a free way
const CELL = 0.5
const BODY = 0.4 // half the width that must pass, metres
const REACH = 200 // this far from the keep-free zone counts as free

type Report = (message: string, id?: string) => void
type Fields<T> = { [K in keyof T]: (value: unknown, at: string, report: Report) => T[K] | undefined }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reads an object with exactly these fields; undefined if anything is wrong. An `ignored` field may be there too. */
function record<T>(fields: Fields<T>, build: (read: <K extends keyof T & string>(key: K) => T[K] | undefined) => T | undefined, ignored: readonly string[] = []) {
  return (value: unknown, at: string, report: Report): T | undefined => {
    if (!isRecord(value)) return void report(`${at || 'the map'} must be an object`)
    const id = typeof value.id === 'string' ? value.id : undefined
    const unknown = Object.keys(value).filter((key) => !Object.hasOwn(fields, key) && !ignored.includes(key))
    for (const key of unknown) report(`unknown field ${at}${at && '.'}${key}`, id)
    const result = build((key) => {
      const path = `${at}${at && '.'}${key}`
      if (!Object.hasOwn(value, key)) return void report(`missing field ${path}`, id)
      return fields[key](value[key], path, (message, own) => report(message, own ?? id))
    })
    return unknown.length ? undefined : result
  }
}

const text = (value: unknown, at: string, report: Report) => (typeof value === 'string' ? value : void report(`${at} must be a text`))

const number = (value: unknown, at: string, report: Report) => (typeof value === 'number' && Number.isFinite(value) ? value : void report(`${at} must be a number`))

function coordinate(value: unknown, at: string, report: Report) {
  const read = number(value, at, report)
  if (read === undefined || Math.abs(read) <= LIMITS.coordinate) return read
  report(`${at} is more than ${LIMITS.coordinate} m from 0`)
}

const version = (value: unknown, _at: string, report: Report) => (value === 1 ? 1 : void report('version must be 1'))

const surface = (value: unknown, at: string, report: Report) => SURFACES.find((known) => known === value) ?? void report(`${at} must be asphalt, dirt, sand or wet`)

function list<T>(max: number, one: (value: unknown, at: string, report: Report) => T | undefined) {
  return (value: unknown, at: string, report: Report): T[] | undefined => {
    if (!Array.isArray(value)) return void report(`${at} must be a list`)
    if (value.length > max) return void report(`${at} has more than ${max} items`)
    const items: T[] = []
    for (let i = 0; i < value.length; i++) {
      const item = one(value[i], `${at}[${i}]`, report)
      if (item !== undefined) items.push(item)
    }
    return items.length === value.length ? items : undefined
  }
}

// min: 0 for a road that follows the land, whose heights are above it
function point(min: number) {
  return (value: unknown, at: string, report: Report): RoadPoint | undefined => {
    if (!Array.isArray(value) || value.length < 2 || value.length > 3) return void report(`${at} must be [x, z] or [x, z, height]`)
    const x = coordinate(value[0], `${at}[0]`, report)
    const z = coordinate(value[1], `${at}[1]`, report)
    let height = value.length === 3 ? number(value[2], `${at}[2]`, report) : 0
    if (height !== undefined && (height < min || height > LIMITS.height)) height = void report(`${at}[2] must be from ${min} to ${LIMITS.height}`)
    return x === undefined || z === undefined || height === undefined ? undefined : withHeight([x, z], height)
  }
}

const isPoints = (value: unknown): value is RoadPoint[] => Array.isArray(value) && value.every((p) => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every((n) => typeof n === 'number'))
// The array of the input, not a copy: lineOf keeps one curve for each array. Only a written height 0 needs a new one.
function points(min: number) {
  const pointList = list(LIMITS.roadPoints, point(min))
  return (value: unknown, at: string, report: Report) => {
    const read = pointList(value, at, report)
    return read && isPoints(value) && !value.some((p) => p[2] === 0) ? value : read
  }
}

const gate = record<Gate>({ id: text, x: coordinate, z: coordinate, height: number, turn: number, width: number }, (read) => {
  const id = read('id'), x = read('x'), z = read('z'), height = read('height'), turn = read('turn'), width = read('width')
  if (id === undefined || x === undefined || z === undefined || height === undefined || turn === undefined || width === undefined) return
  return { id, x, z, height, turn, width }
})

const ownHeight = (value: unknown, at: string, report: Report) => (value === true || value === undefined ? value : void report(`${at} must be true`))

const roadFrom = (min: number) => record<Road>({ id: text, surface, width: number, points: points(min), ownHeight }, (read) => {
  const id = read('id'), kind = read('surface'), width = read('width'), line = read('points'), own = read('ownHeight')
  if (id === undefined || kind === undefined || width === undefined || line === undefined) return
  return { id, surface: kind, width, points: line, ...(own && { ownHeight: own }) }
})

const followRoad = roadFrom(0)
const ownRoad = roadFrom(-LIMITS.height)

function road(value: unknown, at: string, report: Report) {
  const read = isRecord(value) && value.ownHeight === true ? ownRoad : followRoad
  return read(isRecord(value) ? { ownHeight: undefined, ...value } : value, at, report)
}

const object = record<MapObject>({ id: text, asset: text, x: coordinate, z: coordinate, turn: number, scale: number, seed: number }, (read) => {
  const id = read('id'), asset = read('asset'), x = read('x'), z = read('z'), turn = read('turn'), scale = read('scale'), seed = read('seed')
  if (id === undefined || asset === undefined || x === undefined || z === undefined || turn === undefined || scale === undefined || seed === undefined) return
  return { id, asset, x, z, turn, scale, seed }
})

const wall = record<Wall>({ id: text, asset: text, x: coordinate, z: coordinate, turn: number, pieces: list(LIMITS.wallPieces, text) }, (read) => {
  const id = read('id'), asset = read('asset'), x = read('x'), z = read('z'), turn = read('turn'), pieces = read('pieces')
  if (id === undefined || asset === undefined || x === undefined || z === undefined || turn === undefined || pieces === undefined) return
  return { id, asset, x, z, turn, pieces }
})

const hole = record<Hole>({ id: text, asset: text, x: coordinate, z: coordinate, turn: number }, (read) => {
  const id = read('id'), asset = read('asset'), x = read('x'), z = read('z'), turn = read('turn')
  if (id === undefined || asset === undefined || x === undefined || z === undefined || turn === undefined) return
  return { id, asset, x, z, turn }
})

/** Whether all of a square is within LIMITS.coordinate. */
export const inGrassArea = (column: number, row: number) => Math.min(column, row) * GRASS_SIZE >= -LIMITS.coordinate && (Math.max(column, row) + 1) * GRASS_SIZE <= LIMITS.coordinate

const isSquare = (value: unknown): value is GrassSquare => Array.isArray(value) && value.length === 3 && value.every(Number.isInteger)

// One report for a whole list, not one for each square: a file can hold thousands of wrong ones
function squares(value: unknown, at: string, report: Report): GrassSquare[] | undefined {
  if (!Array.isArray(value)) return void report(`${at} must be a list`)
  if (value.length > LIMITS.grass) return void report(`${at} has more than ${LIMITS.grass} items`)
  if (!value.every(isSquare)) return void report(`${at}: a square must be [column, row, turn] in whole numbers`)
  if (value.some(([, , turn]) => turn < 0 || turn > 3)) return void report(`${at}: turn must be 0, 1, 2 or 3`)
  if (!value.every(([column, row]) => inGrassArea(column, row))) return void report(`${at}: a square is more than ${LIMITS.coordinate} m from 0`)
  return value
}

const isCorner = (value: unknown): value is LandCorner => Array.isArray(value) && value.length === 3 && Number.isInteger(value[0]) && Number.isInteger(value[1]) && Number.isFinite(value[2])

function land(value: unknown, at: string, report: Report): LandCorner[] | undefined {
  if (!Array.isArray(value)) return void report(`${at} must be a list`)
  if (value.length > LIMITS.land) return void report(`${at} has more than ${LIMITS.land} items`)
  if (!value.every(isCorner)) return void report(`${at}: a corner must be [column, row, height], column and row whole numbers`)
  if (value.some(([column, row]) => Math.max(Math.abs(column), Math.abs(row)) * LAND_STEP > LIMITS.coordinate)) return void report(`${at}: a corner is more than ${LIMITS.coordinate} m from 0`)
  if (value.some(([, , height]) => height === 0)) return void report(`${at}: a corner at height 0 must be left out`)
  if (value.some(([, , height]) => Math.abs(height) > LIMITS.height)) return void report(`${at}: a height must be from -${LIMITS.height} to ${LIMITS.height}`)
  if (value.some(([, , height]) => Math.round(height * 10) / 10 !== height)) return void report(`${at}: a height must be in steps of 0.1`)
  if (new Set(value.map(([column, row]) => `${column} ${row}`)).size < value.length) return void report(`${at}: a corner is there twice`)
  return value
}

function grassName(value: unknown, at: string, report: Report) {
  const read = text(value, at, report)
  if (read === undefined || GRASS.has(read)) return read
  report(`unknown grass asset ${read.slice(0, 40)}`)
}

const grass = record<Grass>({ asset: grassName, plates: squares }, (read) => {
  const asset = read('asset'), plates = read('plates')
  if (asset === undefined || plates === undefined) return
  return { asset, plates }
})

const mapFile = record<MapFile>(
  {
    version,
    id: text,
    gates: list(LIMITS.gates, gate),
    roads: list(LIMITS.roads, road),
    objects: list(LIMITS.objects, object),
    walls: list(LIMITS.walls, wall),
    holes: list(LIMITS.holes, hole),
    grass: list(GRASS.size, grass),
    land,
  },
  (read) => {
    const version = read('version'), id = read('id'), gates = read('gates'), roads = read('roads'), objects = read('objects'), walls = read('walls'), holes = read('holes'), grass = read('grass'), land = read('land')
    if (version === undefined || id === undefined || gates === undefined || roads === undefined || objects === undefined || walls === undefined || holes === undefined || grass === undefined || land === undefined) return
    return { version, id, gates, roads, objects, walls, holes, ...(grass.some(({ plates }) => plates.length) && { grass }), ...(land.length > 0 && { land }) }
  },
  // Calculated from the roads again, so the ones in a file are not read
  ['bridges'],
)

/** Whether all of the hole is on one road. The one rule of the file check and the editor. */
export function holeOnRoad({ x, z, turn }: { x: number; z: number; turn: number }, size: { length: number; width: number }, roads: readonly { half: number; line: RoadLine }[]): boolean {
  // The corners and the middles of the sides, turned as Three.js turns around y
  const edge: Point[] = []
  for (const a of [-1, 0, 1]) {
    for (const b of [-1, 0, 1]) {
      if (a === 0 && b === 0) continue
      const along = (a * size.length) / 2, across = (b * size.width) / 2
      edge.push([x + along * Math.cos(turn) + across * Math.sin(turn), z - along * Math.sin(turn) + across * Math.cos(turn)])
    }
  }
  return roads.some(({ half, line }) => edge.every((p) => distanceToRoad(p, line, half + 1, true) <= half))
}

/** The road that a circle touches. The one rule of the file check and the brush. */
export function roadUnder<T extends { half: number; line: RoadLine }>(at: Point, radius: number, roads: readonly T[]): T | undefined {
  return roads.find(({ half, line }) => distanceToRoad(at, line, half + radius + 1) <= half + radius)
}

/** Whether a circle touches the keep-free zone or the house. */
export const touchesGarage = (at: Point, radius: number): boolean => distanceToBox(at, KEEP_FREE) <= radius || distanceToBox(at, HOUSE) <= radius

/** The road whose edge is nearest to the garage exit, and the sample there. */
function roadAtGarage<T extends { half: number; line: RoadLine }>(roads: readonly T[]): { road: T; sample: number } | undefined {
  const exitX = (KEEP_FREE.minX + KEEP_FREE.maxX) / 2
  let nearest: { road: T; sample: number; gap: number } | undefined
  for (const road of roads) {
    for (const [sample, [x, z]] of road.line.samples.entries()) {
      const gap = Math.hypot(x - exitX, z - KEEP_FREE.minZ) - road.half
      if (!nearest || gap < nearest.gap) nearest = { road, sample, gap }
    }
  }
  return nearest
}

/** The steepness and the jumps of a road on hills, from its whole height at every metre. Nothing for a road that the land does not lift: its own heights are exact. */
export function climbOnLand(road: Road, line: RoadLine, ground: Ground) {
  if (ground.isFlat) return
  const length = alongOf(line.samples).at(-1) ?? 0
  const at = Array.from({ length: Math.ceil(length) + 1 }, (_, i) => Math.min(i, length))
  const base = at.map((metres) => ground.baseAt(road, metres))
  if (base.every((height) => Math.abs(height) <= 1e-9)) return
  return climbOf(base.map((height, i) => height + heightAt(road.points, at[i])), at)
}

// Many roads on top of each other make thousands of pairs, more warnings help nobody
const MOST_STEPS = 100

/** Checks parsed JSON. Without a map the shape is wrong. */
export function readMap(value: unknown): { map?: MapFile; problems: Problem[] } {
  const problems: Problem[] = []
  const error: Report = (message, id) => problems.push({ level: 'error', id, message })
  const warn: Report = (message, id) => problems.push({ level: 'warning', id, message })
  // A file without grass or land has no such field
  const map = mapFile(isRecord(value) ? { grass: [], land: [], ...value } : value, '', error)
  if (!map) return { problems }

  let count = 0
  let length = 0
  for (const { points } of map.roads) {
    count += points.length
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  }
  if (count > LIMITS.allPoints) error(`more than ${LIMITS.allPoints} points in roads`)
  if (length > LIMITS.length) error(`roads are longer than ${LIMITS.length} m together`)
  if (map.walls.reduce((sum, { pieces }) => sum + pieces.length, 0) > LIMITS.allPieces) error(`more than ${LIMITS.allPieces} pieces in walls`)
  if ((map.grass ?? []).reduce((sum, { plates }) => sum + plates.length, 0) > LIMITS.grass) error(`more than ${LIMITS.grass} grass squares`)
  if (problems.length) return { problems }

  checkIds(map, error)
  checkGrass(map.grass ?? [], error)
  if (map.gates.length !== 0 && map.gates.length !== 2) error('a map has 0 or 2 gates')
  for (const { id, height, width } of map.gates) {
    if (height !== 0) error('gate height must be 0', id)
    if (width <= 0) error('width must be above 0', id)
    else if (width > LIMITS.width) error(`width must be ${LIMITS.width} or less`, id)
  }
  for (const { id, points } of map.roads) {
    if (points.length < 2) error('needs 2 points or more', id)
    if (points.some(([x, z], i) => i > 0 && x === points[i - 1][0] && z === points[i - 1][1])) error('two points next to each other are the same', id)
  }

  const roads: { id: string; half: number; line: RoadLine; points: RoadPoint[]; surface: Road['surface']; road: Road }[] = []
  for (const road of map.roads) {
    const { id, surface, width, points } = road
    if (width <= 0) error('width must be above 0', id)
    else if (width > LIMITS.width) error(`width must be ${LIMITS.width} or less`, id)
    const own = points.filter(([x, z], i) => i === 0 || x !== points[i - 1][0] || z !== points[i - 1][1])
    if (own.length < 2) continue
    const kept = own.length === points.length ? points : own
    const half = width > 0 ? Math.min(width, LIMITS.width) / 2 : 0
    roads.push({ id, half, line: lineOf(kept), points: kept, surface, road: { ...road, width: 2 * half, points: kept } })
  }

  // The land with the roads that can be read
  const ground = groundOf({ roads: roads.map(({ road }) => road), gates: map.gates, land: map.land })
  for (const { id, surface, line, points, road } of roads) {
    const { percent, takeOff } = climbOnLand(road, line, ground) ?? { percent: percentOf(points), takeOff: takeOffOf(points) }
    if (percent > MAX_SLOPE[surface]) warn(`the steepest place is ${percent} %, more than ${MAX_SLOPE[surface]} % for ${surface}`, id)
    if (takeOff < TOP_SPEED) warn(`at a hill top the bike leaves the ground from ${Math.floor(takeOff)} km/h`, id)
  }

  if (map.gates.length === 2) {
    // base: what the land lifts the road by at that end. Infinity is its length
    const ends = roads.flatMap(({ id, line, points, road }) => endsOf(line).map((end, i) => (
      { ...end, road: id, base: ground.baseAt(road, i === 0 ? 0 : Infinity), point: heightOf(points[i === 0 ? 0 : points.length - 1]) })))
    map.gates.forEach(({ id, x, z, turn, width }, i) => {
      const near = ends.filter(({ at }) => Math.hypot(at[0] - x, at[1] - z) <= AT_END)
      // cos below 0: more than 90 degrees away, also for turns outside -PI to PI
      if (near.length && near.every((end) => Math.cos(turn - (i === 0 ? end.into : end.out)) < -1e-9)) error(`gate ${i + 1} must point ${i === 0 ? 'into' : 'out of'} the road`, id)
      for (const { road, base, point } of near) {
        const height = base ? Math.round((base + point) * 100) / 100 : point
        if (height) warn(`road ${road} is at ${height} m at gate ${i + 1}, ${base ? 'it must be 0 there' : 'set the height of its end to 0'}`, road)
      }
      // The middle and both ends of the gate, which stands across the road
      const half = Math.min(Math.max(width, 0), LIMITS.width) / 2
      const under = [0, half, -half].map((side) => ground.landAt(x + side * Math.sin(turn), z + side * Math.cos(turn)))
      const land = Math.round(under.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) * 100) / 100
      if (land) warn(`gate ${i + 1} is on land at ${land} m, the land must be 0 there`, id)
    })
  }

  const solids: { id: string; at: Point; radius: number }[] = []
  for (const { id, asset, x, z, scale, seed } of map.objects) {
    const known = ASSETS.get(asset)
    if (!Number.isInteger(seed) || seed < 0) error('seed must be a whole number, 0 or more', id)
    if (!known) {
      error(`unknown asset ${asset}`, id)
      continue
    }
    if (scale < known.minScale || scale > known.maxScale) error(`scale must be from ${known.minScale} to ${known.maxScale}`, id)
    // A wrong scale must not make the checks below slow
    else if (known.solid) solids.push({ id, at: [x, z], radius: known.radius * scale })
  }
  for (const { id, at, radius } of solids) {
    const hit = roadUnder(at, radius, roads)
    if (hit) error(`solid object is on road ${hit.id}`, id)
  }

  const walls: { id: string; area: Area }[] = []
  for (const wall of map.walls) {
    const { id, asset, pieces } = wall
    const kind = WALL_KINDS.get(asset)
    if (!kind) {
      error(`unknown asset ${asset}`, id)
      continue
    }
    if (!pieces.length) error('needs 1 piece or more', id)
    const allowed = piecesOf(kind)
    const wrong = pieces.find((piece) => !allowed.includes(piece))
    if (wrong !== undefined) error(`piece ${wrong.slice(0, 40)} is not allowed for ${asset}`, id)
    if (!pieces.length || wrong !== undefined) continue
    if (placesOf(wall).some(({ x, z }) => Math.max(Math.abs(x), Math.abs(z)) > LIMITS.coordinate)) error(`a piece is more than ${LIMITS.coordinate} m from 0`, id)
    const area = areaOf(wall)
    walls.push({ id, area })
    const road = roads.find(({ half, line }) => roadInArea(area, line, half))
    if (road) error(`road ${road.id} is in the area of the wall`, id)
    const solid = solids.find(({ at, radius }) => circleInArea(area, at, radius))
    if (solid) error(`solid object ${solid.id} is in the area of the wall`, id)
  }

  for (const { id, asset, x, z, turn } of map.holes) {
    const size = HOLES.get(asset)
    if (!size) {
      error(`unknown asset ${asset}`, id)
      continue
    }
    if (!holeOnRoad({ x, z, turn }, size, roads)) error('hole is not fully on one road', id)
  }

  if (map.gates.length === 0) {
    for (const { id, at, radius } of solids) {
      if (touchesGarage(at, radius)) error('solid object touches the keep-free zone or the house', id)
    }
    for (const { id, area } of walls) {
      if (boxInArea(area, KEEP_FREE) || boxInArea(area, HOUSE)) error('wall touches the keep-free zone or the house', id)
    }
    for (const { id, half, line } of roads) {
      if (line.samples.some((b, i) => i > 0 && segmentToBox(line.samples[i - 1], b, HOUSE) <= half)) error('road crosses the house', id)
    }
    const nearest = roadAtGarage(roads)
    if (nearest) {
      const { road, sample } = nearest
      const at = alongOf(road.line.samples)[sample]
      const height = ground.baseAt(road.road, at) + heightAt(road.points, at)
      // The small extra: a road at exactly 0.1 m can come out a hair above it
      if (Math.abs(height) > 0.1 + 1e-9) warn(`the road at the garage is at ${Math.round(height * 10) / 10} m, it must be 0 there`, road.id)
    }
    if (!hasFreeWay(roads, solids, walls.map(({ area }) => area))) problems.push({ level: 'warning', message: 'no free way from the keep-free zone to a road' })
  }

  for (const { roads: [first, second], heights } of ground.steps.slice(0, MOST_STEPS)) {
    const [a, b] = heights.map((height) => Math.round(height * 10) / 10)
    warn(`road ${first} is at ${a} m and road ${second} at ${b} m beside each other, the land has a step between them`, first)
  }

  return { map, problems }
}

function checkIds({ id, gates, roads, objects, walls, holes }: MapFile, error: Report) {
  if (id === '') error('the map id is empty')
  const seen = new Set<string>()
  for (const item of [...gates, ...roads, ...objects, ...walls, ...holes]) {
    if (item.id === '') error('empty id', item.id)
    else if (seen.has(item.id)) error('id is used twice', item.id)
    seen.add(item.id)
  }
}

/** One problem for each kind of mistake and plate name: a file can hold thousands of wrong squares. */
function checkGrass(grass: readonly Grass[], error: Report) {
  const told = new Set<string>()
  const once = (message: string, first = '') => {
    if (!told.has(message)) error(message + first)
    told.add(message)
  }
  const listed = new Set<string>()
  const taken = new Set<string>()
  for (const { asset, plates } of grass) {
    const name = asset.slice(0, 40)
    if (listed.has(asset)) once(`grass ${name} is listed twice`)
    listed.add(asset)
    for (const [column, row] of plates) {
      const square = `column ${column}, row ${row}`
      if (taken.has(square)) once(`grass ${name}: a square is there twice`, `, first at ${square}`)
      taken.add(square)
    }
  }
}

/** 0 if the segment touches the box or is inside it. */
export function segmentToBox(a: Point, b: Point, box: Box): number {
  // Cut the segment by the four sides; something left means it is in the box
  let from = 0
  let to = 1
  for (const [start, step, min, max] of [[a[0], b[0] - a[0], box.minX, box.maxX], [a[1], b[1] - a[1], box.minZ, box.maxZ]]) {
    if (step === 0) {
      if (start < min || start > max) to = -1
      continue
    }
    const enter = (min - start) / step, leave = (max - start) / step
    from = Math.max(from, Math.min(enter, leave))
    to = Math.min(to, Math.max(enter, leave))
  }
  if (from <= to) return 0
  const corners: Point[] = [[box.minX, box.minZ], [box.minX, box.maxZ], [box.maxX, box.minZ], [box.maxX, box.maxZ]]
  return Math.min(distanceToBox(a, box), distanceToBox(b, box), ...corners.map((corner) => distanceToSegment(corner, a, b)))
}

/** Fills a grid from the keep-free zone. Free means: it reaches a road, or gets REACH metres away. */
function hasFreeWay(roads: { half: number; line: RoadLine }[], solids: { at: Point; radius: number }[], walls: Area[]): boolean {
  if (!roads.length) return false
  const minX = KEEP_FREE.minX - REACH, minZ = KEEP_FREE.minZ - REACH
  const columns = Math.ceil((KEEP_FREE.maxX + REACH - minX) / CELL)
  const rows = Math.ceil((KEEP_FREE.maxZ + REACH - minZ) / CELL)
  const closed = new Uint8Array(columns * rows) // blocked or already found
  // The cells whose middle can be in the box or within `reach` of it, row by row
  const near = (box: Box, reach: number, run: (cell: number, middle: Point) => void) => {
    for (let row = Math.max(0, Math.floor((box.minZ - reach - minZ) / CELL)); row <= Math.min(rows - 1, Math.floor((box.maxZ + reach - minZ) / CELL)); row++) {
      for (let column = Math.max(0, Math.floor((box.minX - reach - minX) / CELL)); column <= Math.min(columns - 1, Math.floor((box.maxX + reach - minX) / CELL)); column++) {
        run(row * columns + column, [minX + (column + 0.5) * CELL, minZ + (row + 0.5) * CELL])
      }
    }
  }
  for (const { at: [x, z], radius } of solids) {
    near({ minX: x, maxX: x, minZ: z, maxZ: z }, radius + BODY, (cell, [cx, cz]) => {
      if (Math.hypot(cx - x, cz - z) <= radius + BODY) closed[cell] = 1
    })
  }
  for (const shape of walls.flatMap(({ shapes }) => shapes)) {
    near(shape, BODY, (cell, middle) => {
      if (!closed[cell] && distanceToShape(middle, shape) <= BODY) closed[cell] = 1
    })
  }
  near(HOUSE, BODY, (cell, middle) => {
    if (distanceToBox(middle, HOUSE) <= BODY) closed[cell] = 1
  })

  const found: number[] = []
  const visit = (column: number, row: number) => {
    const cell = row * columns + column
    if (closed[cell]) return
    closed[cell] = 1
    found.push(cell)
  }
  near(KEEP_FREE, 0, (cell, middle) => {
    if (distanceToBox(middle, KEEP_FREE) === 0) visit(cell % columns, Math.floor(cell / columns))
  })
  for (let i = 0; i < found.length; i++) {
    const column = found[i] % columns, row = Math.floor(found[i] / columns)
    if (column === 0 || row === 0 || column === columns - 1 || row === rows - 1) return true
    visit(column - 1, row)
    visit(column + 1, row)
    visit(column, row - 1)
    visit(column, row + 1)
  }
  // Closed in: is a road inside?
  return found.some((cell) => {
    const p: Point = [minX + ((cell % columns) + 0.5) * CELL, minZ + (Math.floor(cell / columns) + 0.5) * CELL]
    return roads.some(({ half, line }) => distanceToRoad(p, line, half + 1) <= half)
  })
}
