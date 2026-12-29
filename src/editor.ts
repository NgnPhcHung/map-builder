// The editor state outside React, as in dotto: subscribe and getSnapshot. Every change makes a new map.
import { ASSETS, HOLES, WALL_KINDS } from './assets.ts'
import type { Asset } from './assets.ts'
import { UNEVEN } from './bridges.ts'
import type { Bridge } from './bridges.ts'
import { BRUSH_RADIUS, ROW_GAP, createRow, createStroke } from './brush.ts'
import type { Brush, Density } from './brush.ts'
import { alongOf, distanceToRoad, distanceToSegment, lineOf, stepsOf } from './curve.ts'
import type { Point, RoadPoint } from './curve.ts'
import { createFreehand } from './freehand.ts'
import { createGrassStroke } from './grass.ts'
import type { GrassBrush } from './grass.ts'
import { groundOf } from './ground.ts'
import { heightAt, heightOf, pointMetres, withHeight } from './heights.ts'
import { GROUPS, SEEDS, familyOf, findItem, gateSnap, hitGarage, hitGate, hitHole, hitObject, hitWall, newObject, roadsAt, shapesOf, turnBack, turnOfRoad } from './items.ts'
import type { Found } from './items.ts'
import { LAND_STEPS, createLandStroke } from './land.ts'
import type { LandBrush } from './land.ts'
import { LIMITS, SURFACES, holeOnRoad } from './map-file.ts'
import type { Garage, Gate, Grass, Hole, LandCorner, MapFile, MapObject, Road, Wall } from './map-file.ts'
import { RANDOM_RANGES, WALL_PIECES, WALL_REACH, between, nearestRoad, randomHoles, randomWall, rollBrush, rollGrass } from './random.ts'
import { heightBeside, lengthOf, nearestOn, pointAt, roadOfHole } from './road-shape.ts'
import { HIT, SLOP } from './view.ts'
import { areaOf, nextStraight, otherSide, placesOf, withKind } from './walls.ts'

export type Surface = Road['surface']
export type Tool = 'select' | Surface | 'object' | 'brush' | 'row' | 'grass' | 'land' | 'hole' | 'gate' | 'garage' | 'wall' | 'scale' | 'picture' // the last two are for the screenshot
export type Selection = { road: string; point?: number; item?: undefined } | { item: string; road?: undefined; point?: undefined } // item: an object, hole, gate, wall or the garage
export type ItemPatch = { turn?: number; scale?: number; asset?: string; seed?: number; width?: number }
export type EditorState = {
  readonly map: MapFile
  readonly selection?: Selection
  readonly tool: Tool
  readonly kind: string // what the Object tool places: an exact name, or a name without shape for a random shape
  readonly holeKind: string // what the Hole tool places
  readonly wallKind: string // what the Wall tool places
  readonly brush: Brush // kinds: the ones of its group that are on
  readonly randomOn: boolean // the Random switch of the Object, Brush, Grass, Hole and Wall tools
  readonly scatterGroup: Asset['group'] // what the Object tool places with Random on
  readonly painting: Brush // what the next stroke uses: the brush, or the rolled one
  readonly grassBrush: GrassBrush // the Grass tool: what is set
  readonly grassPainting: GrassBrush // what its next stroke uses: the set one, or the rolled one
  readonly landBrush: LandBrush // the Land tool
  readonly rowGap: number // metres between the things of a row
  readonly chosen: readonly string[] // ids of objects; never together with `selection`
  readonly draft: readonly RoadPoint[] // the road being drawn, not in the map yet
  readonly extending?: { road: string; end: 'start' | 'end' } // the draft goes on from that end; its first point is that end
  readonly drawing: boolean // the draft is drawn by hand now: it ends at the mouse
  readonly notice: string // why the last action was refused
  readonly canUndo: boolean
  readonly canRedo: boolean
}
export type Editor = ReturnType<typeof createEditor>

export const WIDTHS: Record<Surface, number> = { asphalt: 10.6, dirt: 4, sand: 4, wet: 4 } // all but asphalt are estimates
export const MAX_STEPS = 200
const DOUBLE_MS = 400
const COPY_GAP = 0.5 // metres between a thing and its copy
const HOLE_COPY_REACH = 20 // metres along its road
const NO_COPY = 'No room for a copy'
const ROW_DEFAULT = 5 // metres between the things of a row
const HAND_LIMIT = 1.5 // metres that a road drawn by hand may be from the mouse, or SLOP pixels if that is more
const NONE: readonly string[] = [] // nothing is chosen

const clamp = (value: number) => Math.min(LIMITS.coordinate, Math.max(-LIMITS.coordinate, value))
export const isRoadTool = (tool: Tool): tool is Surface => SURFACES.some((surface) => surface === tool)
export const isPaintTool = (tool: Tool) => tool === 'brush' || tool === 'grass' || tool === 'land' // a circle at the mouse, painted while held
export const isPlaceTool = (tool: Tool) => tool === 'object' || tool === 'hole' || tool === 'gate' || tool === 'garage' || tool === 'wall' // one click places
export const isCardTool = (tool: Tool) => tool !== 'select' && tool !== 'scale' && tool !== 'picture' // a card of the tray is taken
export const inside = ([x, z]: Point): Point => [clamp(x), clamp(z)]
/** A saved map with a thing outside this cannot be opened again. */
const within = ({ x, z }: { x: number; z: number }) => Math.max(Math.abs(x), Math.abs(z)) <= LIMITS.coordinate

/** How far an object reaches from its foot, with the crown of a tree. */
const halfOf = ({ asset, scale }: MapObject) => {
  const known = ASSETS.get(asset)
  return (known?.crown ?? known?.radius ?? 0) * scale
}

/** The map with these objects moved by the way from `[x, z]` to `to`. The group stops as one at the limit of the map. */
function createMove(map: MapFile, ids: readonly string[], [x, z]: Point) {
  const held = new Set(ids)
  const group = map.objects.filter(({ id }) => held.has(id))
  const limited = (way: number, places: number[]) => Math.min(Math.max(way, -LIMITS.coordinate - Math.min(...places)), LIMITS.coordinate - Math.max(...places))
  const xs = group.map((item) => item.x), zs = group.map((item) => item.z)
  return ([toX, toZ]: Point): MapFile => {
    const dx = limited(toX - x, xs), dz = limited(toZ - z, zs)
    // The same map for no move: the drag is then no step
    if (!dx && !dz) return map
    return { ...map, objects: map.objects.map((item) => (held.has(item.id) ? { ...item, x: clamp(item.x + dx), z: clamp(item.z + dz) } : item)) }
  }
}

const same = (a: RoadPoint, b: RoadPoint) => a[0] === b[0] && a[1] === b[1]
const distance = (a: RoadPoint, b: RoadPoint) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Topmost first: points of the selected road, objects, holes, gates, walls, points of other roads, road surfaces, the garage. */
export function hitTest(map: MapFile, selection: Selection | undefined, at: Point, tolerance: number): Selection | undefined {
  const roads = [...map.roads].reverse()
  const selected = roads.find((road) => road.id === selection?.road)
  const pointOf = (road: Road): Selection | undefined => {
    let best: number | undefined
    let nearest = tolerance
    road.points.forEach((point, i) => {
      const away = distance(at, point)
      if (away <= nearest) [best, nearest] = [i, away]
    })
    if (best !== undefined) return { road: road.id, point: best }
  }
  const above = (selected && pointOf(selected)) ?? hitItem(map, at, tolerance)
  if (above) return above
  for (const road of roads) {
    const hit = pointOf(road)
    if (hit) return hit
  }
  const road = roads.find(({ width, points }) => {
    const reach = Math.max(width / 2, tolerance)
    return distanceToRoad(at, lineOf(points), reach + 1) <= reach
  })
  return road ? { road: road.id } : garageAt(map, at, tolerance)
}

/** The house is under all else: a road or a thing on it is taken first. */
const garageAt = ({ garage }: MapFile, at: Point, tolerance: number): Selection | undefined => (garage && hitGarage(garage, at, tolerance) ? { item: garage.id } : undefined)

function hitItem({ objects, holes, gates, walls }: MapFile, at: Point, tolerance: number): Selection | undefined {
  const found = objects.findLast((item) => hitObject(item, at, tolerance)) ?? holes.findLast((item) => hitHole(item, at, tolerance)) ?? gates.findLast((item) => hitGate(item, at, tolerance)) ?? walls.findLast((item) => hitWall(item, at, tolerance))
  return found && { item: found.id }
}

/** The road with one more point, on the curve where it is nearest to `at`. */
function withPointAt(points: RoadPoint[], at: Point): { points: RoadPoint[]; index: number } | undefined {
  const { samples } = lineOf(points)
  let nearest = 0
  for (let i = 1; i < samples.length; i++) if (distance(at, samples[i]) < distance(at, samples[nearest])) nearest = i
  let index = 1
  for (let end = stepsOf(points[0], points[1]); end < nearest && index < points.length - 1; index++) end += stepsOf(points[index], points[index + 1])
  const point = inside(samples[nearest])
  if (same(point, points[index - 1]) || same(point, points[index])) return
  // The height of the curve there, so the road keeps its shape
  return { points: points.toSpliced(index, 0, withHeight(point, Math.round(heightAt(points, alongOf(samples)[nearest]) * 100) / 100)), index }
}

/** Why these roads are too much, or nothing. */
function tooMuch(roads: readonly { points: readonly RoadPoint[] }[]): string | undefined {
  if (roads.length > LIMITS.roads) return `No more than ${LIMITS.roads} roads`
  let count = 0
  let length = 0
  for (const { points } of roads) {
    if (points.length > LIMITS.roadPoints) return `No more than ${LIMITS.roadPoints} points in one road`
    count += points.length
    for (let i = 1; i < points.length; i++) length += distance(points[i], points[i - 1])
  }
  if (count > LIMITS.allPoints) return `No more than ${LIMITS.allPoints} points in the map`
  if (length > LIMITS.length) return `Roads can be ${LIMITS.length} m long together`
}

const onMap = ({ points }: Road) => points.every(([x, z]) => within({ x, z }))

/** The road with the new points at one end, at the height of that end. */
export function extendedRoad(road: Road, end: 'start' | 'end', added: readonly RoadPoint[]): Road {
  const height = heightOf(road.points[end === 'start' ? 0 : road.points.length - 1])
  const points = added.map(([x, z]) => withHeight([x, z], height))
  return { ...road, points: end === 'start' ? [...points.reverse(), ...road.points] : [...road.points, ...points] }
}

/** The map with the draft in it as a road, as the release of the button or Enter makes it. */
export function mapWithDraft({ map, tool, draft, extending }: Pick<EditorState, 'map' | 'tool' | 'draft' | 'extending'>, id: string = crypto.randomUUID()): MapFile {
  if (draft.length < 2) return map
  if (extending) return { ...map, roads: map.roads.map((road) => (road.id === extending.road ? extendedRoad(road, extending.end, draft.slice(1)) : road)) }
  if (!isRoadTool(tool)) return map
  return { ...map, roads: [...map.roads, { id, surface: tool, width: WIDTHS[tool], points: [...draft] }] }
}

export const emptyMap = (): MapFile => ({ version: 1, id: crypto.randomUUID(), gates: [], roads: [], objects: [], walls: [], holes: [] })

/** A map with no grass has no grass field, so it is saved byte for byte as a map from before the grass. */
const withGrass = ({ grass: _, ...map }: MapFile, grass: Grass[]): MapFile => (grass.length ? { ...map, grass } : map)
const withoutGarage = ({ garage: _, ...map }: MapFile): MapFile => map
const withLand = ({ land: _, ...map }: MapFile, land: LandCorner[]): MapFile => (land.length ? { ...map, land } : map)
const clampRadius = (radius: number) => Math.min(BRUSH_RADIUS.max, Math.max(BRUSH_RADIUS.min, radius))

/** The road with the other choice of its height. Each point stays where it is; only a point below the land goes up to it. */
function withChoice(map: MapFile, road: Road, own: boolean): Road {
  const { ownHeight: _, ...follow } = road
  const ground = groundOf({ ...map, roads: map.roads.map((other) => (other === road ? follow : other)) })
  const at = pointMetres(road.points)
  const points = road.points.map((point, i) => {
    // What the land lifts the road by while it follows the land. In whole tenths, so there and back is exact
    const base = Math.round(ground.baseAt(follow, at[i]) * 10)
    const height = Math.round(heightOf(point) * 10) + (own ? base : -base)
    return withHeight(point, Math.min(LIMITS.height * 10, Math.max(own ? -LIMITS.height * 10 : 0, height)) / 10)
  })
  return own ? { ...follow, points, ownHeight: true } : { ...follow, points }
}

/** The lowest height of a road point: a road that follows the land is above it. */
export const lowestOf = (road: Road): number => (road.ownHeight ? -LIMITS.height : 0)

export function createEditor(start: MapFile = emptyMap(), random: () => number = Math.random) {
  let map = start
  let selection: Selection | undefined
  let tool: Tool = 'select'
  let kind = 'Tree_Pine'
  // Rolled before the click, as the picture at the mouse shows it
  let nextObject: MapObject | undefined
  const rollNext = () => {
    nextObject = newObject(kind, [0, 0], random)
  }
  const takeKind = (next: string) => {
    if (next === kind) return
    kind = next
    rollNext()
  }
  let holeKind = 'Road_Pothole'
  let wallKind = 'Wall_Stone'
  let draft: readonly RoadPoint[] = []
  let extending: EditorState['extending']
  // A press of a road tool, until its release. `before` and `pressed`: the draft before and after it.
  // `moved`: the mouse has drawn. `full`: a limit stopped it.
  let hand: { before: readonly RoadPoint[]; pressed: readonly RoadPoint[]; add: (at: Point) => Point[]; at: Point; tolerance: number; moved?: boolean; full?: boolean } | undefined
  const kindsOf = (group: Asset['group']) => GROUPS.find((item) => item.group === group)?.kinds ?? []
  const off = new Set<string>() // kinds taken out of the brush mix
  let brush: Brush = { group: 'tree', kinds: kindsOf('tree'), radius: 8, density: 'normal' }
  // Grass has its own step, a row its own objects. Without all it is the object eraser.
  let stroke: { before: MapFile; at: Point; radius: number; paint?: ReturnType<typeof createStroke>; grass?: ReturnType<typeof createGrassStroke>; row?: (to: Point, room: number) => MapObject[]; land?: ReturnType<typeof createLandStroke> } | undefined
  let rowGap = ROW_DEFAULT
  let chosen = NONE
  let grabbed: Point | undefined // the place of the press on one of the chosen objects
  let randomOn = false
  let scatterGroup: Asset['group'] = 'tree'
  let rolled = brush // used only with Random on
  const painting = () => (randomOn ? rolled : brush)
  let grassBrush: GrassBrush = { kind: 'Field_Low', radius: 8 }
  let rolledGrass = grassBrush // used only with Random on
  const grassPainting = () => (randomOn ? rolledGrass : grassBrush)
  const reroll = () => {
    if (randomOn) rolled = rollBrush(brush, random)
  }
  // Only for the Grass tool: the other tools keep their random numbers
  const rerollGrass = () => {
    if (randomOn && tool === 'grass') rolledGrass = rollGrass(random)
  }
  let landBrush: LandBrush = { mode: 'raise', radius: 8, step: 0.5 }
  let notice = ''
  let past: MapFile[] = []
  let future: MapFile[] = []
  // A group has no selection: it keeps the way to move all its objects
  let drag: { before: MapFile; selection: Selection; move?: undefined } | { before: MapFile; selection?: undefined; move: (to: Point) => MapFile } | undefined
  let last: { at: Point; time: number; plus?: boolean } | undefined

  const listeners = new Set<() => void>()
  const snapshot = (): EditorState => ({ map, selection, tool, kind, holeKind, wallKind, brush, randomOn, scatterGroup, painting: painting(), grassBrush, grassPainting: grassPainting(), landBrush, rowGap, chosen, draft, extending, drawing: hand !== undefined && draft !== hand.pressed, notice, canUndo: past.length > 0 || draft.length > (extending ? 1 : 0), canRedo: future.length > 0 && !draft.length })
  let state = snapshot()
  const emit = () => {
    state = snapshot()
    for (const listener of listeners) listener()
  }

  const remember = (before: MapFile) => {
    past = [...past, before].slice(-MAX_STEPS)
    future = []
  }
  const change = (patch: Partial<MapFile>) => {
    remember(map)
    map = { ...map, ...patch }
    // An action that works ends the message of an earlier one
    notice = ''
  }
  const withRoad = (id: string, patch: Partial<Road>) => map.roads.map((road) => (road.id === id ? { ...road, ...patch } : road))
  const selectedRoad = () => map.roads.find((road) => road.id === selection?.road)

  /** Where the dragged thing is, as one comparable text. */
  const spot = (of: MapFile, { road, point, item }: Selection) => {
    if (item === undefined) return String(of.roads.find((other) => other.id === road)?.points[point ?? -1])
    const found = findItem(of, item)
    return found && `${found.value.x} ${found.value.z} ${found.value.turn}`
  }

  /** A point of the draft at this place: a longer road goes on at the height of its end. */
  const placed = (at: Point): RoadPoint => (extending ? withHeight(at, heightOf(draft[0])) : at)

  /** The roads of the map with this draft in them. */
  const withDraft = (next: readonly RoadPoint[], roads = map.roads) => {
    const longer = extending
    return longer ? roads.map((road) => (road.id === longer.road ? extendedRoad(road, longer.end, next.slice(1)) : road)) : [...roads, { points: next }]
  }

  /** The press can go on as a drag: the road then follows the mouse. */
  const startHand = (before: readonly RoadPoint[], at: Point, tolerance: number) => {
    const [x, z] = draft[draft.length - 1]
    const { add } = createFreehand([x, z], Math.max(HAND_LIMIT, (tolerance * SLOP) / HIT))
    hand = { before, pressed: draft, add, at, tolerance }
  }

  /** One move of a road drawn by hand. */
  const drawTo = (where: Point) => {
    if (!hand || hand.full) return
    const { add, pressed, at: press, tolerance } = hand
    const at = inside(where)
    const drawn = add(at)
    // Back at its press with no point kept, it is a click again
    let next = drawn.length < 2 && distance(at, press) <= tolerance ? pressed : [...pressed, ...drawn.map(placed)]
    if (next === draft) return
    const refused = tooMuch(withDraft(next))
    if (refused) {
      // What is shown stays: points cut off the new list would take the end back
      hand.full = true
      next = draft
      notice = refused
    }
    hand.moved = true
    draft = next
    emit()
  }

  /** One move of the brush, the eraser or a road drawn by hand. */
  const paintTo = (where: Point) => {
    if (hand) return drawTo(where)
    if (!stroke) return
    const at = inside(where), from = stroke.at
    stroke.at = at
    if (stroke.row) {
      // The whole row anew, from the press to here
      const room = LIMITS.objects - stroke.before.objects.length
      // The real end: a limit on x and z one by one would turn the line. The row stops at the limit itself
      const added = stroke.row(where, room)
      notice = added.length >= room ? `No more than ${LIMITS.objects} objects` : ''
      map = added.length ? { ...stroke.before, objects: stroke.before.objects.concat(added) } : stroke.before
    } else if (stroke.grass) {
      const { grass, full } = stroke.grass(from, at)
      const text = full ? `No more than ${LIMITS.grass} grass squares` : ''
      if (!grass && text === notice) return
      notice = text
      if (grass) map = withGrass(map, grass)
    } else if (stroke.land) {
      const { land, full } = stroke.land(from, at)
      const text = full ? `No more than ${LIMITS.land} land corners` : ''
      if (!land && text === notice) return
      notice = text
      if (land) map = withLand(map, land)
    } else if (!stroke.paint) {
      const { radius } = stroke
      const objects = map.objects.filter((item) => ASSETS.get(item.asset)?.group !== brush.group || distanceToSegment([item.x, item.z], from, at) > radius)
      if (objects.length === map.objects.length) return
      map = { ...map, objects }
    } else {
      const room = LIMITS.objects - map.objects.length
      const added = stroke.paint(from, at, room)
      const full = added.length >= room ? `No more than ${LIMITS.objects} objects` : ''
      if (!added.length && full === notice) return
      notice = full
      if (added.length) map = { ...map, objects: map.objects.concat(added) }
    }
    emit()
  }

  const endStroke = () => {
    if (!stroke) return
    const { before, grass, land } = stroke
    stroke = undefined
    if (map !== before) remember(before)
    if (grass) rerollGrass()
    else if (!land) reroll()
    emit()
  }

  /** The release after a drag by hand ends the road. A press that has drawn nothing is a click: its point stays. */
  const endHand = () => {
    if (hand && draft !== hand.pressed) finish()
    hand = undefined
  }

  /** What a drag by hand has drawn goes: the draft from before its press is back. False with nothing drawn. */
  const dropHand = () => {
    if (!hand?.moved) return false
    draft = hand.before
    hand = undefined
    last = undefined
    notice = ''
    emit()
    return true
  }

  const endDrag = () => {
    endStroke()
    endHand()
    grabbed = undefined
    if (!drag) return
    const { before, selection } = drag
    drag = undefined
    if (selection && spot(before, selection) === spot(map, selection)) map = before
    else if (map !== before) remember(before)
    emit()
  }

  const roadLines = () => map.roads.map(({ width, points }) => ({ half: width / 2, line: lineOf(points) }))
  const holeFits = (hole: Hole) => {
    const size = HOLES.get(hole.asset)
    return size !== undefined && holeOnRoad(hole, size, roadLines())
  }
  const HOLE_OFF = 'A hole must be fully on one road'
  const HOLE_UNDER = `${HOLE_OFF}, with no other road above it` // where the road at the mouse is seen

  /** The map with this object, hole, gate, wall or garage in place of the one with its id. */
  const replaced = (next: MapObject | Hole | Gate | Wall | Garage): MapFile => {
    const found = findItem(map, next.id)
    if (!found) return map
    const { index } = found
    if ('pieces' in next) return { ...map, walls: map.walls.with(index, next) }
    if ('scale' in next) return { ...map, objects: map.objects.with(index, next) }
    if ('height' in next) return { ...map, gates: map.gates.with(index, next) }
    if ('asset' in next) return { ...map, holes: map.holes.with(index, next) }
    return { ...map, garage: next }
  }

  /** Where a copy of this hole goes: the first place on its road where it fits, forward and then back. */
  const holeBeside = (hole: Hole, id: string, bridges: readonly Bridge[]): Hole | undefined => {
    const size = HOLES.get(hole.asset)
    const ground = groundOf(map)
    const road = roadOfHole(hole, map.roads, bridges, ground)
    const on = road && nearestOn([hole.x, hole.z], lineOf(road.points), road.width)
    if (!size || !road || !on) return
    // The copy keeps the distance from the middle line and the turn against the road
    const across = (hole.z - on.at[1]) * on.along[0] - (hole.x - on.at[0]) * on.along[1]
    const turnOf = ([x, z]: Point) => Math.atan2(-z, x)
    for (const way of [1, -1]) {
      for (let away = size.length + COPY_GAP; away <= HOLE_COPY_REACH; away += 0.5) {
        const metres = on.metres + way * away
        if (metres < 0 || metres > lengthOf(road)) break
        const { at, along } = pointAt(road, metres)
        const bend = turnOf(along) - turnOf(on.along)
        const next = { ...hole, id, x: at[0] - along[1] * across, z: at[1] + along[0] * across, turn: hole.turn + Math.atan2(Math.sin(bend), Math.cos(bend)) }
        const free = map.holes.every((other) => distance([other.x, other.z], [next.x, next.z]) >= (size.length + (HOLES.get(other.asset)?.length ?? 0)) / 2)
        if (free && within(next) && roadOfHole(next, map.roads, bridges, ground) === road) return next
      }
    }
  }

  /** The list with a copy of this thing in it, or why there is none. */
  const withCopy = (found: Exclude<Found, { kind: 'gate' | 'garage' }>, id: string, bridges: readonly Bridge[]): Partial<MapFile> | string => {
    if (found.kind === 'object') {
      if (map.objects.length >= LIMITS.objects) return `No more than ${LIMITS.objects} objects`
      const offset = 2 * halfOf(found.value) + COPY_GAP
      const beside = [offset, -offset].map((way) => ({ ...found.value, id, x: found.value.x + way })).find(within)
      return beside ? { objects: [...map.objects, beside] } : NO_COPY
    }
    if (found.kind === 'wall') {
      if (map.walls.length >= LIMITS.walls) return `No more than ${LIMITS.walls} walls`
      if (map.walls.reduce((sum, { pieces }) => sum + pieces.length, found.value.pieces.length) > LIMITS.allPieces) return `No more than ${LIMITS.allPieces} wall pieces in the map`
      const { minX, maxX } = areaOf(found.value)
      const offset = maxX - minX + COPY_GAP
      // Every piece, not only the start
      const beside = [offset, -offset].map((way) => ({ ...found.value, id, x: found.value.x + way })).find((wall) => placesOf(wall).every(within))
      return beside ? { walls: [...map.walls, beside] } : NO_COPY
    }
    if (map.holes.length >= LIMITS.holes) return `No more than ${LIMITS.holes} holes`
    const hole = holeBeside(found.value, id, bridges)
    return hole ? { holes: [...map.holes, hole] } : `${NO_COPY} on this road`
  }

  /** Why one more piece in this wall, or in a new one, is not allowed. */
  const piecesFull = (wall?: Wall) => {
    if (wall && wall.pieces.length >= LIMITS.wallPieces) return `No more than ${LIMITS.wallPieces} pieces in one wall`
    if (map.walls.reduce((sum, { pieces }) => sum + pieces.length, 0) >= LIMITS.allPieces) return `No more than ${LIMITS.allPieces} wall pieces in the map`
  }
  /** Whether one more wall piece is allowed; if not, the notice says why. */
  const roomForPiece = (wall: Wall) => {
    const full = piecesFull(wall)
    if (full) notice = full
    return !full
  }
  const selectedWall = () => map.walls.find((wall) => wall.id === selection?.item)
  /** One button of the selected wall: one undo step. */
  const changeWall = (build: (wall: Wall) => Wall | undefined) => {
    endDrag()
    const wall = selectedWall()
    if (!wall) return
    notice = ''
    const next = build(wall)
    if (next) change(replaced(next))
    emit()
  }

  /** One click of the Object tool with Random on. */
  const scatter = (at: Point) => {
    const room = LIMITS.objects - map.objects.length
    if (room <= 0) return void (notice = `No more than ${LIMITS.objects} objects`)
    const ranges = RANDOM_RANGES[scatterGroup]
    const radius = between(ranges.radius, random)
    const count = Math.min(between(ranges.count, random), room)
    const paint = createStroke(map, { group: scatterGroup, kinds: kindsOf(scatterGroup), radius, density: 'normal' }, random)
    const added: MapObject[] = []
    // A small circle gets few tries in one go
    for (let i = 0; i < 10 && added.length < count; i++) added.push(...paint(at, at, count - added.length))
    if (!added.length) notice = 'No room for objects here'
    else change({ objects: map.objects.concat(added) })
  }

  /** One click of the Wall tool with Random on. */
  const scatterWall = (at: Point) => {
    const used = map.walls.reduce((sum, { pieces }) => sum + pieces.length, 0)
    const road = nearestRoad(map.roads, at)
    if (LIMITS.allPieces - used < WALL_PIECES[0]) notice = `No more than ${LIMITS.allPieces} wall pieces in the map`
    else if (!road || road.away > WALL_REACH) notice = 'Click closer to a road'
    else {
      const wall = randomWall(map, at, LIMITS.allPieces - used, random)
      if (!wall) notice = 'No room for a wall here'
      else {
        change({ walls: [...map.walls, wall] })
        selection = { item: wall.id }
      }
    }
  }

  /** Where a hole can go. `seen` is the road that the map shows at the mouse, or null. */
  const holeGround = (at: Point, seen: Selection | null | undefined, bridges: readonly Bridge[]) => {
    // Only a road under the click and as high as the seen one there takes a hole: the seen one, or one it joins in a junction
    const seenRoad = map.roads.find(({ id }) => id === seen?.road)
    const ground = groundOf(map)
    const level = seenRoad && heightBeside(seenRoad, bridges, at, ground)
    const roads = seen === undefined ? map.roads : roadsAt(map.roads, at).filter((road) => level !== undefined && Math.abs(heightBeside(road, bridges, at, ground) - level) <= UNEVEN).reverse() // back to the order of the map, for roadsAt
    const belongs = (hole: Hole, of: readonly Road[]) => {
      const road = roadOfHole(hole, map.roads, bridges, ground)
      return road !== undefined && of.includes(road)
    }
    return { roads, belongs, off: seen === undefined ? HOLE_OFF : HOLE_UNDER }
  }

  /** One click of the Hole tool with Random on. */
  const scatterHoles = (at: Point, seen: Selection | null | undefined, bridges: readonly Bridge[]) => {
    const { roads, belongs, off } = holeGround(at, seen, bridges)
    const added = randomHoles({ ...map, roads }, at, random).filter((hole) => seen === undefined || belongs(hole, roads))
    if (map.holes.length >= LIMITS.holes) notice = `No more than ${LIMITS.holes} holes`
    else if (!added.length) notice = off
    else change({ holes: [...map.holes, ...added] })
  }

  /** What a click of the Object, Hole, Gate or Wall tool adds here without Random, or why it adds nothing. */
  const toPlace = (at: Point, tolerance: number, seen: Selection | null | undefined, bridges: readonly Bridge[]): Found | string | undefined => {
    const [x, z] = at
    if (tool === 'object') {
      if (map.objects.length >= LIMITS.objects) return `No more than ${LIMITS.objects} objects`
      return nextObject && { kind: 'object', index: map.objects.length, value: { ...nextObject, x, z } }
    }
    if (tool === 'hole') {
      if (map.holes.length >= LIMITS.holes) return `No more than ${LIMITS.holes} holes`
      const { roads, belongs, off } = holeGround(at, seen, bridges)
      // The road on top first; its direction is the turn of the hole
      const near = roadsAt(roads, at)
      const hole = near
        .map((road): Hole => ({ id: crypto.randomUUID(), asset: holeKind, x, z, turn: turnOfRoad(road.points, at) }))
        // With a seen road, it must belong to the road that gave the turn, not to one above it
        .find((next, i) => (seen === undefined ? holeFits(next) : belongs(next, [near[i]])))
      return hole ? { kind: 'hole', index: map.holes.length, value: hole } : off
    }
    if (tool === 'wall') {
      const full = map.walls.length >= LIMITS.walls ? `No more than ${LIMITS.walls} walls` : piecesFull()
      return full ?? { kind: 'wall', index: map.walls.length, value: { id: crypto.randomUUID(), asset: wallKind, x, z, turn: 0, pieces: [nextStraight(wallKind, [])] } }
    }
    if (tool === 'garage') {
      if (map.gates.length) return 'A map with gates has no garage'
      // There is one garage: a click moves it and keeps its turn
      return { kind: 'garage', index: 0, value: { id: map.garage?.id ?? crypto.randomUUID(), x, z, turn: map.garage?.turn ?? 0 } }
    }
    if (map.garage) return 'Delete the garage first: a map with gates has no garage'
    if (map.gates.length >= 2) return 'A map has 0 or 2 gates'
    const snap = gateSnap(map.roads, at, tolerance, map.gates.length)
    // The width is from the road the gate stands on: after a snap, the road that was snapped to
    const road = snap ? map.roads.findLast((other) => {
      const own = gateSnap([other], at, tolerance)
      return own?.x === snap.x && own.z === snap.z
    }) : roadsAt(map.roads, at)[0]
    const width = road?.width ?? WIDTHS.asphalt
    const spot = snap ?? { x, z, turn: road ? turnOfRoad(road.points, at) : 0 }
    return { kind: 'gate', index: map.gates.length, value: { id: crypto.randomUUID(), ...spot, height: 0, width } }
  }

  const add = (found: Found) => {
    if (found.kind === 'object') {
      change({ objects: [...map.objects, found.value] })
      rollNext()
    } else if (found.kind === 'hole') change({ holes: [...map.holes, found.value] })
    else if (found.kind === 'gate') change({ gates: [...map.gates, found.value] })
    else if (found.kind === 'garage') {
      const { x, z } = found.value
      // A click where it stands is no undo step
      if (map.garage?.x !== x || map.garage.z !== z) change({ garage: found.value })
      selection = { item: found.value.id }
    } else {
      change({ walls: [...map.walls, found.value] })
      selection = { item: found.value.id }
    }
  }

  /** One click of the Object, Hole, Gate, Garage or Wall tool. */
  const place = (at: Point, tolerance: number, seen: Selection | null | undefined, bridges: readonly Bridge[]) => {
    notice = ''
    if (randomOn && tool === 'object') scatter(at)
    else if (randomOn && tool === 'hole') scatterHoles(at, seen, bridges)
    // At the most walls the click says so, as without Random
    else if (randomOn && tool === 'wall' && map.walls.length < LIMITS.walls) scatterWall(at)
    else {
      const found = toPlace(at, tolerance, seen, bridges)
      if (typeof found === 'string') notice = found
      else if (found) add(found)
    }
    emit()
  }

  /** A copy of all chosen objects beside the whole group, or why there is none: never a part of it. */
  const groupBeside = (): MapObject[] | string => {
    const held = new Set(chosen)
    const group = map.objects.filter(({ id }) => held.has(id))
    if (map.objects.length + group.length > LIMITS.objects) return `No more than ${LIMITS.objects} objects`
    const width = Math.max(...group.map((item) => item.x + halfOf(item))) - Math.min(...group.map((item) => item.x - halfOf(item)))
    const way = [width + COPY_GAP, -width - COPY_GAP].find((way) => group.every(({ x, z }) => within({ x: x + way, z })))
    return way === undefined ? NO_COPY : group.map((item) => ({ ...item, id: crypto.randomUUID(), x: item.x + way }))
  }

  /** The objects with these ids. One of them is the normal selection. */
  const take = (ids: readonly string[]) => {
    const wanted = new Set(ids)
    const found = map.objects.filter(({ id }) => wanted.has(id)).map(({ id }) => id)
    chosen = found.length > 1 ? found : NONE
    selection = found.length === 1 ? { item: found[0] } : undefined
  }

  /** Drags the selected object, hole, gate, wall or garage. */
  const dragItem = (id: string, [x, z]: Point, tolerance: number) => {
    const found = findItem(map, id)
    if (!found) return
    notice = ''
    if (found.kind === 'object' || found.kind === 'wall' || found.kind === 'garage') map = replaced({ ...found.value, x, z })
    else if (found.kind === 'hole') {
      // Off a road the hole stays at the last good place
      const next = { ...found.value, x, z }
      if (holeFits(next)) map = replaced(next)
      else notice = HOLE_OFF
    } else {
      const before = drag && findItem(drag.before, id)
      map = replaced({ ...found.value, ...(gateSnap(map.roads, [x, z], tolerance, found.index) ?? { x, z, turn: before?.value.turn ?? found.value.turn }) })
    }
    emit()
  }

  /** Ends the longer road. With `keep` the new points go into it, as one step. */
  const endExtend = (keep: boolean) => {
    if (!extending) return
    const { road: id } = extending
    const road = map.roads.find((item) => item.id === id)
    if (!keep) notice = ''
    else if (road && draft.length > 1) change(mapWithDraft({ map, tool, draft, extending }))
    extending = undefined
    draft = []
    tool = 'select'
    selection = road && { road: id }
    last = undefined
    emit()
  }

  const finish = () => {
    // It ends a drag by hand too. A drag is no click, and the message of a limit that stopped it stays
    const cut = hand?.full ? notice : ''
    if (hand?.moved) last = undefined
    hand = undefined
    if (extending) endExtend(true)
    else if (draft.length && isRoadTool(tool)) {
      if (draft.length >= 2) {
        const id = crypto.randomUUID()
        change(mapWithDraft({ map, tool, draft, extending }, id))
        selection = { road: id }
      }
      draft = []
      emit()
    }
    if (cut) {
      notice = cut
      emit()
    }
  }

  const removeDraftPoint = () => {
    // The first point of a longer road is the end that it has already
    if (extending && draft.length === 1) return endExtend(false)
    draft = draft.slice(0, -1)
    notice = ''
    emit()
  }

  /** False when the point was refused. */
  const addDraftPoint = (at: Point, tolerance: number): boolean => {
    const end = draft.at(-1)
    if (end && distance(end, at) <= tolerance) return true
    const next = [...draft, placed(at)]
    const refused = tooMuch(withDraft(next))
    notice = refused ?? ''
    if (!refused) {
      draft = next
      selection = undefined
    }
    emit()
    return !refused
  }

  const insertPoint = (id: string, at: Point) => {
    const road = map.roads.find((item) => item.id === id)
    const added = road && withPointAt(road.points, at)
    if (!added) return
    const roads = withRoad(id, { points: added.points })
    notice = tooMuch(roads) ?? ''
    if (!notice) {
      change({ roads })
      selection = { road: id, point: added.index }
    }
    emit()
  }

  /** After undo or redo a point number can mean another point, so it stays only with the same points. */
  const restore = (next: MapFile) => {
    const before = selectedRoad()
    map = next
    const after = selectedRoad()
    // Only the objects that are still there
    if (chosen.length) take(chosen)
    else if (selection?.item !== undefined) {
      if (!findItem(map, selection.item)) selection = undefined
    } else if (!after) selection = undefined
    else if (after.points !== before?.points) selection = { road: after.id }
    notice = ''
    emit()
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => state,

    setTool: (next: Tool) => {
      endDrag()
      finish()
      if (next === 'object' && tool !== 'object') rollNext()
      tool = next
      rerollGrass()
      if (next !== 'select') {
        selection = undefined
        chosen = NONE
      }
      last = undefined
      notice = ''
      emit()
    },
    setRowGap: (metres: number) => {
      endDrag()
      notice = metres >= ROW_GAP.min && metres <= ROW_GAP.max ? '' : `The distance must be from ${ROW_GAP.min} to ${ROW_GAP.max} m`
      if (!notice) rowGap = metres
      emit()
    },
    /** Takes these objects together. Ids of other things are not taken. */
    choose: (ids: readonly string[]) => {
      endDrag()
      finish()
      tool = 'select'
      take(ids)
      last = undefined
      notice = ''
      emit()
    },
    setKind: (next: string) => {
      if (!ASSETS.has(next) && !shapesOf(next).length) return
      takeKind(next)
      emit()
    },
    setBrush: (patch: { group?: Asset['group']; radius?: number; density?: Density }) => {
      endDrag()
      const { group = brush.group, radius = brush.radius, density = brush.density } = patch
      if (!Number.isFinite(radius)) return
      const before = brush.group
      brush = { group, density, radius: clampRadius(radius), kinds: kindsOf(group).filter((name) => !off.has(name)) }
      if (group !== before) reroll()
      emit()
    },
    /** Takes a kind out of the mix or back in. The last one stays. */
    toggleKind: (name: string) => {
      endDrag()
      if (!kindsOf(brush.group).includes(name) || (brush.kinds.length === 1 && brush.kinds[0] === name)) return
      if (!off.delete(name)) off.add(name)
      brush = { ...brush, kinds: kindsOf(brush.group).filter((other) => !off.has(other)) }
      reroll()
      emit()
    },
    setGrass: (patch: Partial<GrassBrush>) => {
      endDrag()
      const { kind = grassBrush.kind, radius = grassBrush.radius } = patch
      if (!Number.isFinite(radius)) return
      grassBrush = { kind, radius: clampRadius(radius) }
      emit()
    },
    setLand: (patch: Partial<LandBrush>) => {
      endDrag()
      const { mode = landBrush.mode, radius = landBrush.radius, step = landBrush.step } = patch
      if (!Number.isFinite(radius) || !Number.isFinite(step)) return
      const inLimits = Math.min(LAND_STEPS.max, Math.max(LAND_STEPS.min, step))
      landBrush = { mode, radius: clampRadius(radius), step: Math.round(inLimits * 10) / 10 }
      emit()
    },
    setRandom: (next: boolean) => {
      endDrag()
      randomOn = next
      reroll()
      rerollGrass()
      notice = ''
      emit()
    },
    setScatterGroup: (next: Asset['group']) => {
      scatterGroup = next
      // Only the kinds of this group are on the screen, and a click must not place another one
      const kinds = kindsOf(next)
      if (!kinds.includes(familyOf(kind))) takeKind(kinds[0])
      emit()
    },
    paintTo,
    /** True while a drag or a stroke changes the map. */
    isDragging: () => drag !== undefined || stroke !== undefined,

    /** Another map as one undo step, so the old one can come back. */
    replaceMap: (next: MapFile) => {
      endDrag()
      finish()
      // Not change(): it would keep a field of the old map that the new one does not have, such as grass
      remember(map)
      map = next
      selection = undefined
      chosen = NONE
      last = undefined
      notice = ''
      emit()
    },
    newMap: function () {
      this.replaceMap(emptyMap())
    },

    /** Selects a road, object, hole, gate, wall or the garage by its id. Another id changes nothing. */
    select: (id: string) => {
      const next: Selection | undefined = findItem(map, id) ? { item: id } : map.roads.some((road) => road.id === id) ? { road: id } : undefined
      if (!next) return
      endDrag()
      finish()
      tool = 'select'
      selection = next
      chosen = NONE
      last = undefined
      notice = ''
      emit()
    },
    setWallKind: (next: string) => {
      if (!WALL_KINDS.has(next)) return
      wallKind = next
      emit()
    },
    addPiece: (piece: 'Straight' | 'Curve_Left' | 'Curve_Right') =>
      changeWall((wall) => (roomForPiece(wall) ? { ...wall, pieces: [...wall.pieces, piece === 'Straight' ? nextStraight(wall.asset, wall.pieces) : piece] } : undefined)),
    removePiece: () => changeWall((wall) => (wall.pieces.length > 1 ? { ...wall, pieces: wall.pieces.slice(0, -1) } : undefined)),
    otherSide: () =>
      changeWall((wall) => {
        const next = otherSide(wall)
        // The file cannot hold a start past the limit: such a map could not be opened again
        if (Math.max(Math.abs(next.x), Math.abs(next.z)) <= LIMITS.coordinate) return next
        notice = `The other end is more than ${LIMITS.coordinate} m from 0`
      }),
    setHoleKind: (next: string) => {
      if (!HOLES.has(next)) return
      holeKind = next
      emit()
    },

    /** A main button press. `tolerance` is the hit size in metres. `seen` is what the map shows at the mouse, for Select and Hole: null when it shows nothing for them there. `bridges` are the ones of the map that is shown, for Hole. */
    press: (where: Point, tolerance: number, time: number, erase = false, seen?: Selection | null, bridges: readonly Bridge[] = []): 'point' | 'item' | 'empty' | 'done' | 'stroke' => {
      endDrag()
      if (tool === 'scale' || tool === 'picture') return 'done'
      const at = inside(where)
      if (tool === 'row') {
        notice = ''
        const lay = createRow(map, painting().kinds, rowGap, random)
        stroke = { before: map, at, radius: 0, row: (to, room) => lay(at, to, room) }
        paintTo(at)
        emit()
        return 'stroke'
      }
      if (tool === 'brush') {
        notice = ''
        stroke = { before: map, at, radius: painting().radius, paint: erase ? undefined : createStroke(map, painting(), random) }
        paintTo(at)
        emit()
        return 'stroke'
      }
      if (tool === 'land') {
        notice = ''
        stroke = { before: map, at, radius: landBrush.radius, land: createLandStroke(map, landBrush) }
        paintTo(at)
        emit()
        return 'stroke'
      }
      if (tool === 'grass') {
        notice = ''
        stroke = { before: map, at, radius: grassPainting().radius, grass: createGrassStroke(map, grassPainting(), erase, random) }
        paintTo(at)
        emit()
        return 'stroke'
      }
      const double = last !== undefined && time - last.time < DOUBLE_MS && distance(at, last.at) <= tolerance
      // The second click of a double click on a (+) does nothing: else it puts a point just past the end
      if (double && last?.plus) {
        last = undefined
        return 'done'
      }
      // A placing tool keeps the last click, so a triple click places one thing too
      last = double && (tool === 'select' || isRoadTool(tool)) ? undefined : { at, time }
      if (isRoadTool(tool)) {
        if (double) finish()
        else {
          const before = draft
          if (addDraftPoint(at, tolerance)) {
            startHand(before, at, tolerance)
            return 'stroke'
          }
        }
        return 'done'
      }
      if (isPlaceTool(tool)) {
        if (!double) place(at, tolerance, seen, bridges)
        return 'done'
      }
      // The 3D view does not pick the house: where it sees nothing, the house can be
      const hit = seen === undefined ? hitTest(map, selection, where, tolerance) : (seen ?? garageAt(map, where, tolerance))
      if (double && hit?.road !== undefined && hit.point === undefined && hit.road === selection?.road) {
        insertPoint(hit.road, where)
        return 'done'
      }
      // A press on one of the chosen objects takes all of them with it
      if (hit?.item !== undefined && chosen.includes(hit.item)) {
        grabbed = where
        notice = ''
        emit()
        return 'item'
      }
      chosen = NONE
      selection = hit
      notice = ''
      emit()
      return !hit ? 'empty' : hit.item !== undefined ? 'item' : hit.point === undefined ? 'done' : 'point'
    },

    /** What a click of the Object, Hole, Gate, Garage or Wall tool would add here, for the picture at the mouse. Nothing for what Random picks: the result is not known. */
    preview: (where: Point, tolerance: number, seen?: Selection | null, bridges: readonly Bridge[] = []): Found | undefined => {
      // A gate and the garage have no Random
      if (!isPlaceTool(tool) || (randomOn && tool !== 'gate' && tool !== 'garage')) return
      const found = toPlace(inside(where), tolerance, seen, bridges)
      if (typeof found !== 'string') return found
    },

    /** Moves the selected point, object, hole, gate, wall or garage; all moves until endDrag are one undo step. `tolerance` is for the gate snap. Chosen objects all move by the way from the press to `place`. */
    dragTo: (place: Point, tolerance = 0) => {
      if (chosen.length) {
        // Only after a press on one of them, so that nothing goes on after an undo
        if (!grabbed) return
        drag ??= { before: map, move: createMove(map, chosen, grabbed) }
        if (!drag.move) return
        map = drag.move(place)
        return emit()
      }
      if (selection?.item === undefined && selection?.point === undefined) return
      drag ??= { before: map, selection }
      if (!drag.selection) return
      if (drag.selection.item !== undefined) return dragItem(drag.selection.item, inside(place), tolerance)
      const { road: id, point } = drag.selection
      if (id === undefined || point === undefined) return
      const road = map.roads.find((item) => item.id === id)
      const to = inside(place)
      if (!road || [road.points[point - 1], road.points[point + 1]].some((other) => other && same(other, to))) return
      const roads = withRoad(id, { points: road.points.with(point, withHeight(to, heightOf(road.points[point]))) })
      notice = tooMuch(roads) ?? ''
      if (!notice) map = { ...map, roads }
      emit()
    },

    /** Sets the height of the selected point; all heights until endDrag are one undo step. */
    dragHeight: (height: number) => {
      if (selection?.point === undefined || !Number.isFinite(height)) return
      drag ??= { before: map, selection }
      if (!drag.selection) return
      const { road: id, point } = drag.selection
      if (id === undefined || point === undefined) return
      const road = map.roads.find((item) => item.id === id)
      if (!road) return
      const next = Math.round(Math.min(Math.max(height, lowestOf(road)), LIMITS.height) * 10) / 10
      // The same height keeps the same map, so that nothing is built again
      if (next === heightOf(road.points[point])) return
      notice = ''
      map = { ...map, roads: withRoad(id, { points: road.points.with(point, withHeight(road.points[point], next)) }) }
      emit()
    },
    /** One undo step. Takes them in the given order and leaves out each one that breaks a limit. Answers the roads that are now on the map. */
    addRoads: (roads: readonly Road[]): Road[] => {
      endDrag()
      // The road that is being drawn keeps its place inside the limits
      const held = draft.length ? withDraft(draft) : map.roads
      const added: Road[] = []
      for (const road of roads) if (onMap(road) && !tooMuch([...held, ...added, road])) added.push(road)
      if (added.length) {
        change({ roads: [...map.roads, ...added] })
        emit()
      }
      return added
    },

    /** One undo step, or a text that says which limit stops it; then nothing changes. Ids that are gone are left out. */
    placeRoads: (ids: readonly string[], move: (road: Road) => Road): string | undefined => {
      endDrag()
      const wanted = new Set(ids)
      if (extending && wanted.has(extending.road)) finish()
      if (!map.roads.some(({ id }) => wanted.has(id))) return
      const roads = map.roads.map((road) => (wanted.has(road.id) ? move(road) : road))
      const refused = roads.every(onMap) ? tooMuch(draft.length ? withDraft(draft, roads) : roads) : `A road point is more than ${LIMITS.coordinate} m from 0`
      if (refused) return refused
      change({ roads })
      emit()
    },
    dropHand,
    endDrag,
    finish,
    removeDraftPoint,

    escape: () => {
      if (stroke) {
        map = stroke.before
        stroke = undefined
        notice = ''
        return emit()
      }
      if (dropHand()) return
      endDrag()
      if (extending) return endExtend(false)
      if (draft.length) draft = []
      // The card goes back first, and what is selected stays
      else if (isCardTool(tool)) {
        tool = 'select'
        last = undefined
      } else {
        selection = undefined
        chosen = NONE
      }
      notice = ''
      emit()
    },

    remove: () => {
      // During a drag by hand the last point is under the mouse: there is nothing to take
      if (hand?.moved) return
      endDrag()
      if (draft.length) return removeDraftPoint()
      if (chosen.length) {
        const gone = new Set(chosen)
        change({ objects: map.objects.filter(({ id }) => !gone.has(id)) })
        chosen = NONE
        return emit()
      }
      if (selection?.item !== undefined) {
        const id = selection.item
        if (map.garage?.id === id) {
          // Not change(): it cannot take a field away
          remember(map)
          map = withoutGarage(map)
          selection = undefined
          notice = ''
          return emit()
        }
        const keep = (item: { id: string }) => item.id !== id
        // The second gate becomes the first: the way out turns into a way in
        const gates = map.gates.length === 2 && map.gates[0].id === id ? [turnBack(map.gates[1])] : map.gates.filter(keep)
        change({ objects: map.objects.filter(keep), holes: map.holes.filter(keep), gates, walls: map.walls.filter(keep) })
        selection = undefined
        return emit()
      }
      const road = selectedRoad()
      if (!road) return
      // The two neighbours of the removed point can be the same place
      const points = selection?.point === undefined ? [] : road.points.toSpliced(selection.point, 1).filter((p, i, all) => i === 0 || !same(p, all[i - 1]))
      if (points.length < 2) {
        change({ roads: map.roads.filter((item) => item !== road) })
        selection = undefined
      } else {
        change({ roads: withRoad(road.id, { points }) })
        selection = { road: road.id }
      }
      emit()
    },

    /** The first gate becomes the second and both turn around: one undo step. */
    swapGates: () => {
      endDrag()
      if (map.gates.length !== 2) return
      notice = ''
      change({ gates: [turnBack(map.gates[1]), turnBack(map.gates[0])] })
      emit()
    },

    /** Changes the surface, width or height choice of the selected road: one undo step. */
    setRoad: (patch: { surface?: Surface; width?: number; ownHeight?: boolean }) => {
      endDrag()
      const road = selectedRoad()
      if (!road) return
      const own = road.ownHeight === true
      const { surface = road.surface, width = road.width, ownHeight = own } = patch
      notice = width > 0 && width <= LIMITS.width ? '' : `Width must be above 0 and ${LIMITS.width} or less`
      if (notice || (surface === road.surface && width === road.width && ownHeight === own)) return emit()
      const next = ownHeight === own ? road : withChoice(map, road, ownHeight)
      change({ roads: map.roads.map((other) => (other === road ? { ...next, surface, width } : other)) })
      emit()
    },

    /** The height of the selected road point: one undo step. A value that is not allowed is refused. */
    setHeight: (height: number) => {
      endDrag()
      const road = selectedRoad()
      const index = selection?.point
      if (!road || index === undefined) return
      const lowest = lowestOf(road)
      notice = height >= lowest && height <= LIMITS.height ? '' : `Height must be from ${lowest} to ${LIMITS.height}`
      if (notice || height === heightOf(road.points[index])) return emit()
      change({ roads: withRoad(road.id, { points: road.points.with(index, withHeight(road.points[index], height)) }) })
      emit()
    },

    /** The selected asphalt road goes to the end or the start of the list, so over or under the others: one undo step. */
    moveRoad: (to: 'over' | 'under') => {
      endDrag()
      const road = selectedRoad()
      if (road?.surface !== 'asphalt' || road === map.roads.at(to === 'over' ? -1 : 0)) return
      const others = map.roads.filter((item) => item !== road)
      notice = ''
      change({ roads: to === 'over' ? [...others, road] : [road, ...others] })
      emit()
    },

    /** Turns the selected object, hole, gate, wall or garage while its handle is held: one undo step until `endDrag`. */
    dragTurn: (turn: number) => {
      const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
      if (!found || !selection || !Number.isFinite(turn)) return
      drag ??= { before: map, selection }
      const fits = found.kind !== 'hole' || holeFits({ ...found.value, turn })
      notice = fits ? '' : HOLE_OFF
      if (fits && turn !== found.value.turn) map = replaced({ ...found.value, turn })
      emit()
    },

    /** A second one of the selected object, hole or wall, beside it; the new one is selected. So for chosen objects, all together. `bridges` as for `press`. */
    copy: (bridges: readonly Bridge[] = []) => {
      endDrag()
      if (chosen.length) {
        const copies = groupBeside()
        if (typeof copies === 'string') notice = copies
        else {
          change({ objects: map.objects.concat(copies) })
          chosen = copies.map(({ id }) => id)
          notice = ''
        }
        return emit()
      }
      const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
      if (!found || found.kind === 'gate' || found.kind === 'garage') return
      const id = crypto.randomUUID()
      const next = withCopy(found, id, bridges)
      if (typeof next === 'string') notice = next
      else {
        change(next)
        selection = { item: id }
        notice = ''
      }
      emit()
    },

    /** Draws the selected road on from one of its ends. Ends as a new road ends; Escape drops the new points. `click`: the one on a (+); it can go on as a drag. */
    extend: (end: 'start' | 'end', click?: { at: Point; tolerance: number; time: number }) => {
      endDrag()
      const road = selectedRoad()
      if (!road || road.points.length < 2) return
      extending = { road: road.id, end }
      draft = [road.points[end === 'start' ? 0 : road.points.length - 1]]
      tool = road.surface
      selection = undefined
      last = click && { at: inside(click.at), time: click.time, plus: true }
      if (click) startHand(draft, inside(click.at), click.tolerance)
      notice = ''
      emit()
    },

    /** Changes the selected object, hole, gate, wall or garage: one undo step. A value that is not allowed is refused. */
    setItem: (patch: ItemPatch) => {
      endDrag()
      const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
      if (!found) return
      const { turn = found.value.turn } = patch
      let next: MapObject | Hole | Gate | Wall | Garage | undefined
      let refused = ''
      if (!Number.isFinite(turn)) return
      if (found.kind === 'object') {
        const { asset = found.value.asset, scale = found.value.scale, seed = found.value.seed } = patch
        const limits = ASSETS.get(asset)
        // A file may hold a larger seed, so only a new one has the upper limit
        if (!limits || (patch.seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed < SEEDS))) return
        if (scale >= limits.minScale && scale <= limits.maxScale) next = { ...found.value, asset, turn, scale, seed }
        else refused = `Scale must be from ${limits.minScale} to ${limits.maxScale}`
      } else if (found.kind === 'wall') {
        const { asset = found.value.asset } = patch
        if (!WALL_KINDS.has(asset)) return
        next = { ...(asset === found.value.asset ? found.value : withKind(found.value, asset)), turn }
      } else if (found.kind === 'hole') {
        const hole = { ...found.value, asset: patch.asset ?? found.value.asset, turn }
        if (holeFits(hole)) next = hole
        else refused = HOLE_OFF
      } else if (found.kind === 'garage') {
        next = { ...found.value, turn }
      } else {
        const { width = found.value.width } = patch
        if (width > 0 && width <= LIMITS.width) next = { ...found.value, turn, width }
        else refused = `Width must be above 0 and ${LIMITS.width} or less`
      }
      notice = refused
      // The spread keeps the field order, so equal values give equal text
      if (next && JSON.stringify(next) !== JSON.stringify(found.value)) change(replaced(next))
      emit()
    },
    /** Another seed for the selected object. */
    newLook: function () {
      const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
      if (found?.kind !== 'object') return
      this.setItem({ seed: (found.value.seed + 1 + Math.floor(random() * (SEEDS - 1))) % SEEDS })
    },

    undo: () => {
      endDrag()
      if (extending) {
        const added = draft.length > 1
        endExtend(false)
        // With new points, undo only drops them: the map is the one before
        if (added) return
      } else if (draft.length) return removeDraftPoint()
      const previous = past.at(-1)
      if (!previous) return
      past = past.slice(0, -1)
      future = [...future, map]
      restore(previous)
    },

    redo: () => {
      endDrag()
      const next = future.at(-1)
      if (!next || draft.length) return
      future = future.slice(0, -1)
      past = [...past, map]
      restore(next)
    },
  }
}
