// The pure parts of objects, holes and gates.
import { ASSETS, HOLES } from './assets.ts'
import type { Asset } from './assets.ts'
import { distanceToRoad, endsOf, lineOf, turnFrom } from './curve.ts'
import type { Point, RoadPoint } from './curve.ts'
import { LIMITS } from './map-file.ts'
import type { Gate, Hole, MapFile, MapObject, Road, Wall } from './map-file.ts'
import { LEAVES } from './pictures.ts'
import { areaOf, distanceToShape } from './walls.ts'

// The game measured its trees for seeds up to 59 (../buildrideroam/src/layout.ts)
export const SEEDS = 59

export const familyOf = (asset: string) => asset.replace(/_[ABC]$/, '')
/** The exact names of the shapes, or nothing for a kind with one shape. */
export const shapesOf = (family: string) => ['A', 'B', 'C'].map((shape) => `${family}_${shape}`).filter((name) => ASSETS.has(name))
/** "Tree_Flame" is shown as "Flame tree". */
export const labelOf = (family: string) => {
  const [first, ...rest] = family.split('_')
  return rest.length ? `${rest.join(' ')} ${first.toLowerCase()}` : first
}

const GROUP_LABELS: [Asset['group'], string][] = [['tree', 'Trees'], ['bush', 'Bushes'], ['rock', 'Rocks'], ['small', 'Grass and small things']]
export const GROUPS = GROUP_LABELS.map(([group, label]) => ({
  group,
  label,
  kinds: [...new Set([...ASSETS].filter(([, asset]) => asset.group === group).map(([name]) => familyOf(name)))],
}))

/** `kind` is an exact name, or a family for a random shape. */
export function newObject(kind: string, [x, z]: Point, random: () => number): MapObject {
  const shapes = ASSETS.has(kind) ? [kind] : shapesOf(kind)
  const asset = shapes[Math.floor(random() * shapes.length)]
  const limits = ASSETS.get(asset)
  if (!limits) throw new Error(`unknown asset ${kind}`)
  const scale = limits.minScale + (limits.maxScale - limits.minScale) * random()
  return { id: crypto.randomUUID(), asset, x, z, turn: random() * 2 * Math.PI, scale, seed: Math.floor(random() * SEEDS) }
}

/** The roads under a place, the one drawn last first. */
export function roadsAt(roads: readonly Road[], at: Point): Road[] {
  return roads.filter(({ width, points }) => distanceToRoad(at, lineOf(points), width / 2 + 1) <= width / 2).reverse()
}

/** The direction of the road where it is nearest to `at`, in the order it was drawn. */
export function turnOfRoad(points: RoadPoint[], at: Point): number {
  const { samples } = lineOf(points)
  let nearest = 0
  let best = Infinity
  samples.forEach(([x, z], i) => {
    const away = Math.hypot(x - at[0], z - at[1])
    if (away < best) [nearest, best] = [i, away]
  })
  return turnFrom(samples[Math.max(nearest - 1, 0)], samples[Math.min(nearest + 1, samples.length - 1)])
}

const SNAP = 5 // metres

/** The nearest road end within reach. `index` is the place of the gate in the list: the first looks into the road, the second out of it. */
export function gateSnap(roads: readonly Road[], at: Point, tolerance: number, index = 0): { x: number; z: number; turn: number } | undefined {
  let found: { x: number; z: number; turn: number } | undefined
  let best = Math.max(SNAP, tolerance)
  for (const { points } of roads) {
    for (const { at: [x, z], into, out } of endsOf(lineOf(points))) {
      const away = Math.hypot(x - at[0], z - at[1])
      // The curve can swing past the limit of the file, a gate there could not be loaded again
      if (away <= best && Math.max(Math.abs(x), Math.abs(z)) <= LIMITS.coordinate) [found, best] = [{ x, z, turn: index === 0 ? into : out }, away]
    }
  }
  return found
}

// `tolerance` is the smallest hit size, in metres
export function hitObject({ asset, x, z, scale }: MapObject, at: Point, tolerance: number): boolean {
  const reach = Math.max((ASSETS.get(asset)?.radius ?? 0) * scale, tolerance)
  const dx = at[0] - x, dz = at[1] - z
  return dx * dx + dz * dz <= reach * reach
}

/** The tree whose leaves are at the place. Between two trees the one with the nearer middle of leaves. */
export function crownAt(objects: readonly MapObject[], at: Point): MapObject | undefined {
  let found: MapObject | undefined, nearest = Infinity
  for (const item of objects) {
    // Own keys only: `constructor` is no tree
    if (!Object.hasOwn(LEAVES, item.asset)) continue
    const { x, z, radius } = LEAVES[item.asset]
    const [along, across] = own(item, at)
    const from = Math.hypot(along - x * item.scale, across - z * item.scale)
    if (from <= radius * item.scale && from <= nearest) {
      found = item
      nearest = from
    }
  }
  return found
}

/** Where `at` is, seen from a turned thing: along its own x and its own z. */
function own({ x, z, turn }: { x: number; z: number; turn: number }, at: Point): [number, number] {
  const dx = at[0] - x, dz = at[1] - z
  return [dx * Math.cos(turn) - dz * Math.sin(turn), dx * Math.sin(turn) + dz * Math.cos(turn)]
}

export function hitHole(hole: Hole, at: Point, tolerance: number): boolean {
  const size = HOLES.get(hole.asset)
  const [along, across] = own(hole, at)
  return Math.hypot(along / Math.max((size?.length ?? 0) / 2, tolerance), across / Math.max((size?.width ?? 0) / 2, tolerance)) <= 1
}

/** The gate turned by 180 degrees: a way in becomes a way out. */
export const turnBack = (gate: Gate): Gate => ({ ...gate, turn: gate.turn > 0 ? gate.turn - Math.PI : gate.turn + Math.PI })

export const GATE_DEPTH = 1 // metres, only for drawing and clicks

export function hitGate(gate: Gate, at: Point, tolerance: number): boolean {
  const [along, across] = own(gate, at)
  return Math.abs(along) <= Math.max(GATE_DEPTH / 2, tolerance) && Math.abs(across) <= Math.max(gate.width / 2, tolerance)
}

export const hitWall = (wall: Wall, at: Point, tolerance: number): boolean => areaOf(wall).shapes.some((shape) => distanceToShape(at, shape) <= tolerance)

export type Found = { kind: 'wall'; index: number; value: Wall } | { kind: 'object'; index: number; value: MapObject } | { kind: 'hole'; index: number; value: Hole } | { kind: 'gate'; index: number; value: Gate }

export function findItem({ objects, holes, gates, walls }: MapFile, id: string): Found | undefined {
  const same = (item: { id: string }) => item.id === id
  let index = objects.findIndex(same)
  if (index >= 0) return { kind: 'object', index, value: objects[index] }
  index = holes.findIndex(same)
  if (index >= 0) return { kind: 'hole', index, value: holes[index] }
  index = gates.findIndex(same)
  if (index >= 0) return { kind: 'gate', index, value: gates[index] }
  index = walls.findIndex(same)
  if (index >= 0) return { kind: 'wall', index, value: walls[index] }
}
