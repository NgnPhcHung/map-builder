// The pure part of the Random switch: what one click or one stroke rolls.
import { ASSETS, GRASS_KINDS, HOLES, WALL_KINDS } from './assets.ts'
import type { Asset } from './assets.ts'
import type { Brush, Density } from './brush.ts'
import { distanceToBox, lineOf, turnFrom } from './curve.ts'
import type { Point } from './curve.ts'
import type { GrassBrush } from './grass.ts'
import { roadsAt, turnOfRoad } from './items.ts'
import { HOUSE, KEEP_FREE, LIMITS, holeOnRoad } from './map-file.ts'
import type { Hole, MapFile, Road, Wall } from './map-file.ts'
import { areaOf, areasOverlap, boxInArea, circleInArea, nextStraight, onPiece, placesOf, roadInArea } from './walls.ts'

type Range = readonly [min: number, max: number] // whole numbers, both included

// All estimates. Radius in metres.
export const RANDOM_RANGES: Record<Asset['group'], { radius: Range; count: Range }> = {
  tree: { radius: [5, 20], count: [2, 8] },
  rock: { radius: [3, 10], count: [2, 8] },
  bush: { radius: [3, 10], count: [3, 10] },
  small: { radius: [2, 8], count: [5, 25] },
}
export const HOLE_COUNT: Range = [1, 4]
export const HOLE_RADIUS: Range = [1, 5]
export const WALL_PIECES: Range = [2, 8]
export const WALL_REACH = 30 // metres: the road a random wall faces is this near the click
export const GRASS_RADIUS: Range = [3, 20]

const DENSITIES: Density[] = ['thin', 'normal', 'dense']
const HOLE_TRIES = 5
const WALL_TRIES = 20

export const between = ([min, max]: Range, random: () => number) => min + Math.floor(random() * (max - min + 1))
export const pick = <T>(list: readonly T[], random: () => number): T => list[Math.floor(random() * list.length)]

/** The brush for one stroke: `kinds` are the ticked ones, at least one of them stays. */
export function rollBrush({ group, kinds }: Brush, random: () => number): Brush {
  const some = kinds.filter(() => random() < 0.5)
  return { group, radius: between(RANDOM_RANGES[group].radius, random), density: pick(DENSITIES, random), kinds: some.length ? some : [pick(kinds, random)] }
}

/** The grass for one stroke. */
export const rollGrass = (random: () => number): GrassBrush => ({ kind: pick(GRASS_KINDS, random), radius: between(GRASS_RADIUS, random) })

/** The new holes around a click on a road, maybe none. */
export function randomHoles(map: MapFile, at: Point, random: () => number): Hole[] {
  if (!roadsAt(map.roads, at).length) return []
  const roads = map.roads.map(({ width, points }) => ({ half: width / 2, line: lineOf(points) }))
  const reach = (asset: string) => {
    const size = HOLES.get(asset)
    return size ? Math.hypot(size.length, size.width) / 2 : 0
  }
  const count = Math.min(between(HOLE_COUNT, random), LIMITS.holes - map.holes.length)
  const radius = between(HOLE_RADIUS, random)
  const added: Hole[] = []
  for (let n = 0; n < count; n++) {
    for (let i = 0; i < HOLE_TRIES; i++) {
      const away = n === 0 ? 0 : radius * Math.sqrt(random()), angle = n === 0 ? 0 : 2 * Math.PI * random()
      const x = at[0] + away * Math.cos(angle), z = at[1] + away * Math.sin(angle)
      const asset = pick([...HOLES.keys()], random)
      const size = HOLES.get(asset)
      if (!size || Math.max(Math.abs(x), Math.abs(z)) > LIMITS.coordinate) continue
      if ([...map.holes, ...added].some((other) => Math.hypot(other.x - x, other.z - z) < reach(asset) + reach(other.asset))) continue
      const hole = roadsAt(map.roads, [x, z])
        .map((road): Hole => ({ id: crypto.randomUUID(), asset, x, z, turn: turnOfRoad(road.points, [x, z]) }))
        .find((next) => holeOnRoad(next, size, roads))
      if (!hole) continue
      added.push(hole)
      break
    }
  }
  return added
}

/** The nearest place of a road: how far, where, and the direction of the road there. */
export function nearestRoad(roads: readonly Road[], [x, z]: Point): { away: number; point: Point; turn: number } | undefined {
  let found: { away: number; point: Point; turn: number } | undefined
  for (const { points } of roads) {
    const line = lineOf(points)
    const { samples, chunks } = line
    // Only a strictly nearer sample counts, so a box that is not nearer can be left out
    if (found && distanceToBox([x, z], line) >= found.away) continue
    for (const chunk of chunks) {
      if (found && distanceToBox([x, z], chunk) >= found.away) continue
      for (let i = chunk.from; i <= chunk.to; i++) {
        const away = Math.hypot(samples[i][0] - x, samples[i][1] - z)
        if (!found || away < found.away) found = { away, point: samples[i], turn: turnFrom(samples[Math.max(i - 1, 0)], samples[Math.min(i + 1, samples.length - 1)]) }
      }
    }
  }
  return found
}

// The front of a wall looks to its own -z
const towards = (turn: number, [x, z]: Point, [toX, toZ]: Point) => (-Math.sin(turn) * (toX - x) - Math.cos(turn) * (toZ - z)) / (Math.hypot(toX - x, toZ - z) || 1)

const ALONG = Math.PI / 12 + 0.01 // one curve step, and a little for rounding
const FACING = 0.8 // cosine; lower only past the end of a road

/** Whether a piece that starts here looks at the road and runs along it. */
function faces(roads: readonly Road[], place: { x: number; z: number; turn: number }, piece: string): boolean {
  const middle = onPiece(place, piece, 0.5)
  const turn = place.turn + (piece === 'Curve_Left' ? Math.PI / 24 : piece === 'Curve_Right' ? -Math.PI / 24 : 0)
  const road = nearestRoad(roads, middle)
  // Either direction of the road is along it
  return road !== undefined && Math.abs(Math.asin(Math.sin(turn - road.turn))) <= ALONG && towards(turn, middle, road.point) >= FACING
}

/** Whether no road, solid object or garage is in the wall's ground, as problems.ts checks it, and no other wall. */
function isFree(map: MapFile, wall: Wall): boolean {
  if (placesOf(wall).some(({ x, z }) => Math.max(Math.abs(x), Math.abs(z)) > LIMITS.coordinate)) return false
  const area = areaOf(wall)
  if (map.roads.some(({ width, points }) => roadInArea(area, lineOf(points), width / 2))) return false
  if (map.objects.some(({ asset, x, z, scale }) => {
    const known = ASSETS.get(asset)
    return known?.solid && circleInArea(area, [x, z], known.radius * scale)
  })) return false
  if (map.walls.some((other) => areasOverlap(area, areaOf(other)))) return false
  return map.gates.length !== 0 || !(boxInArea(area, KEEP_FREE) || boxInArea(area, HOUSE))
}

/** A wall from the click that faces the nearest road, or nothing if no shape fits. */
export function randomWall(map: MapFile, [x, z]: Point, room: number, random: () => number): Wall | undefined {
  const road = nearestRoad(map.roads, [x, z])
  if (!road) return
  const turn = towards(road.turn, [x, z], road.point) >= 0 ? road.turn : road.turn > 0 ? road.turn - Math.PI : road.turn + Math.PI
  const most = Math.min(WALL_PIECES[1], LIMITS.wallPieces, room)
  for (let i = 0; i < WALL_TRIES; i++) {
    const asset = pick([...WALL_KINDS.keys()], random)
    const count = Math.min(between(WALL_PIECES, random), most)
    let wall: Wall = { id: crypto.randomUUID(), asset, x, z, turn, pieces: [] }
    while (wall.pieces.length < count) {
      const places = placesOf(wall)
      const fits = [nextStraight(asset, wall.pieces), 'Curve_Left', 'Curve_Right'].filter((piece) => faces(map.roads, places[places.length - 1], piece))
      if (!fits.length) break
      wall = { ...wall, pieces: [...wall.pieces, pick(fits, random)] }
    }
    // 8 pieces turn 120 degrees at most, on a radius above every depth: the row cannot overlap itself
    if (wall.pieces.length >= WALL_PIECES[0] && isFree(map, wall)) return wall
  }
}
