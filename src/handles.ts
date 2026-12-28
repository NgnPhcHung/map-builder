// Where the round handle of the turn and the (+) at the two ends of a road are, for the flat map and the 3D view.
import { HOLES } from './assets.ts'
import type { Bridge } from './bridges.ts'
import { endsOf, lineOf } from './curve.ts'
import type { Point, RoadPoint } from './curve.ts'
import type { EditorState } from './editor.ts'
import { findItem } from './items.ts'
import type { Found } from './items.ts'
import type { MapFile, Road } from './map-file.ts'
import { radiusOf, ringOf } from './mark-lines.ts'
import { lengthOf, metresOfHole, roadOfHole, topAt } from './road-shape.ts'
import { HIT } from './view.ts'
import { areaOf } from './walls.ts'

const TURN_OUT = 24 // pixels outside the mark of the thing
const PLUS_OUT = 26 // pixels outside the end of the road
const LEAST = 10 // pixels, the smallest mark
export const GRIP = 9 // pixels, the radius of a handle
const STEP = Math.PI / 12 // of a turn with Shift

/** `level`: its height above the ground, for the 3D view. */
export type Handle = { at: Point; level: number } & ({ kind: 'turn'; found: Found } | { kind: 'start' | 'end' })

/** How far the mark of the thing goes from its x, z in this direction, in metres. */
function reachOf(found: Found, dx: number, dz: number): number {
  if (found.kind === 'object') return ringOf(found.value)
  if (found.kind === 'gate') return radiusOf(found.value.width / 2)
  if (found.kind === 'hole') return radiusOf((HOLES.get(found.value.asset)?.length ?? 0) / 2)
  // A wall turns around its start, so its mark goes far only along its own row
  const { x, z } = found.value
  return Math.max(0, ...areaOf(found.value).shapes.flatMap(({ points }) => points.map(([px, pz]) => (px - x) * dx + (pz - z) * dz)))
}

/** In the direction of the turn of the thing, outside its mark. `pixel` is the size of one pixel in metres at the thing. */
export function turnHandle(found: Found, pixel: number): Point {
  const { x, z, turn } = found.value
  const dx = Math.cos(turn), dz = -Math.sin(turn)
  const away = Math.max(reachOf(found, dx, dz), LEAST * pixel) + TURN_OUT * pixel
  return [x + away * dx, z + away * dz]
}

const beyond = ({ at: [x, z], out }: { at: Point; out: number }, pixel: number): Point => [x + PLUS_OUT * pixel * Math.cos(out), z - PLUS_OUT * pixel * Math.sin(out)]

/** Outside the two ends of the road, along it. The road must have a length. */
export function endHandles(road: Road, pixel: number): { start: Point; end: Point } {
  const [first, last] = endsOf(lineOf(road.points))
  return { start: beyond(first, pixel), end: beyond(last, pixel) }
}

/** The height of the ground, or of the road, under the thing. */
function footOf(found: Found, { roads }: MapFile, bridges: readonly Bridge[]): number {
  if (found.kind === 'gate') return found.value.height
  if (found.kind !== 'hole') return 0
  const road = roadOfHole(found.value, roads, bridges)
  return road ? topAt(road, bridges, metresOfHole(found.value, road)(found.value.x, found.value.z)) : 0
}

/** The handles of the one selected thing or road. None with another tool, and none while a road is drawn. `pixelAt` is the size of one pixel in metres at a place. */
export function handlesOf({ map, selection, tool, draft }: EditorState, bridges: readonly Bridge[], pixelAt: (at: Point, level: number) => number): Handle[] {
  if (tool !== 'select' || draft.length || !selection) return []
  if (selection.road === undefined) {
    const found = findItem(map, selection.item)
    if (!found) return []
    const level = footOf(found, map, bridges)
    return [{ kind: 'turn', found, level, at: turnHandle(found, pixelAt([found.value.x, found.value.z], level)) }]
  }
  const road = map.roads.find(({ id }) => id === selection.road)
  if (!road || road.points.length < 2) return []
  const metres = [0, lengthOf(road)]
  return endsOf(lineOf(road.points)).map((end, i): Handle => {
    const level = topAt(road, bridges, metres[i])
    return { kind: i ? 'end' : 'start', level, at: beyond(end, pixelAt(end.at, level)) }
  })
}

/** The handle under the mouse in the flat map. A point of the selected road comes before it. */
export function handleAt(state: EditorState, bridges: readonly Bridge[], at: Point, pixel: number): Handle | undefined {
  const near = ([x, z]: RoadPoint, reach: number) => Math.hypot(x - at[0], z - at[1]) <= reach * pixel
  const road = state.map.roads.find(({ id }) => id === state.selection?.road)
  if (road?.points.some((point) => near(point, HIT))) return
  return handlesOf(state, bridges, () => pixel).find((handle) => near(handle.at, GRIP))
}

/** The turn that points from the thing at `center` to the mouse; with `steps`, in steps of 15 degrees. */
export function turnTo([x, z]: Point, [mouseX, mouseZ]: Point, steps: boolean): number {
  const turn = Math.atan2(z - mouseZ, mouseX - x)
  // + 0: the step before 0 degrees must not be -0
  return steps ? Math.round(turn / STEP) * STEP + 0 : turn
}
