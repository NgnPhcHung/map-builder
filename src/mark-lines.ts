// The lines of the marks on the map: the selected thing, the things with errors, and the mouse.
import { ASSETS, HOLES } from './assets.ts'
import type { Bridge } from './bridges.ts'
import { lineOf } from './curve.ts'
import type { Point } from './curve.ts'
import { extendedRoad, isPaintTool, isRoadTool } from './editor.ts'
import type { EditorState, Selection } from './editor.ts'
import { garageArea } from './garage.ts'
import { groundOf } from './ground.ts'
import type { Ground } from './ground.ts'
import { findItem } from './items.ts'
import type { Found } from './items.ts'
import { LIMITS } from './map-file.ts'
import type { Garage, Gate, Hole, MapFile, MapObject, Wall } from './map-file.ts'
import { edgesOf, metresOfHole, roadOfHole, topAt } from './road-shape.ts'
import { areaOf } from './walls.ts'
import type { Area } from './walls.ts'

export type Line3 = [number, number, number][]

const LIFT = 0.05 // metres above its place, so that the line is not inside the surface
export const PARTS = 32 // of a circle
const SMALLEST = 0.5 // metres, the radius of the mark of a thing
// The places of a circle of radius 1, found once
const UNIT = Array.from({ length: PARTS + 1 }, (_, i): [number, number] => {
  const angle = ((i % PARTS) / PARTS) * 2 * Math.PI
  return [Math.cos(angle), Math.sin(angle)]
})

const onGround = (points: readonly Point[], ground: Ground): Line3 => points.map(([x, z]) => [x, ground.landAt(x, z) + LIFT, z])

/** A closed circle. `heightAt` is the height of the surface under each of its places. */
const circle = ([x, z]: Point, radius: number, heightAt: (x: number, z: number) => number): Line3 =>
  UNIT.map(([cos, sin]) => {
    const px = x + radius * cos, pz = z + radius * sin
    return [px, heightAt(px, pz) + LIFT, pz]
  })

// The radius of a mark: never too small to see, never wider than the widest road
export const radiusOf = (metres: number) => Math.max(Math.min(metres, LIMITS.width), SMALLEST)

/** A level ring at the height of its middle: seen from above it needs no more, and there can be 10,000 of them. */
const ringAt = ([x, z]: Point, radius: number, ground: Ground, lift = 0) => {
  const height = ground.landAt(x, z) + lift
  return circle([x, z], radius, () => height)
}
const objectLine = ({ x, z, asset, scale }: MapObject, ground: Ground) => ringAt([x, z], radiusOf((ASSETS.get(asset)?.radius ?? 0) * scale), ground)
/** The radius of the ring of a selected object: around the crown of a tree, so that the leaves do not hide it. */
export const ringOf = ({ asset, scale }: MapObject) => {
  const known = ASSETS.get(asset)
  return radiusOf((known?.crown ?? known?.radius ?? 0) * scale)
}
// The frame of a gate stands on the land under its middle
const gateLine = ({ x, z, width, height }: Gate, ground: Ground) => ringAt([x, z], radiusOf(width / 2), ground, height)
const outlines = ({ shapes }: Area, ground: Ground) => shapes.map(({ points }) => onGround([...points, points[0]], ground))
const wallLines = (wall: Wall, ground: Ground) => outlines(areaOf(wall), ground)
const garageLines = (garage: Garage, ground: Ground) => outlines(garageArea(garage), ground)

function holeLine(hole: Hole, map: MapFile, bridges: readonly Bridge[], ground: Ground): Line3 {
  const radius = radiusOf((HOLES.get(hole.asset)?.length ?? 0) / 2)
  const road = roadOfHole(hole, map.roads, bridges, ground)
  if (!road) return ringAt([hole.x, hole.z], radius, ground)
  const metresOf = metresOfHole(hole, road)
  return circle([hole.x, hole.z], radius, (x, z) => topAt(road, bridges, metresOf(x, z), ground))
}

function itemLines({ kind, value }: Found, map: MapFile, bridges: readonly Bridge[], ground: Ground): Line3[] {
  if (kind === 'wall') return wallLines(value, ground)
  if (kind === 'hole') return [holeLine(value, map, bridges, ground)]
  if (kind === 'garage') return garageLines(value, ground)
  return [kind === 'gate' ? gateLine(value, ground) : ringAt([value.x, value.z], ringOf(value), ground)]
}

/** The lines of the selection, or a ring around each chosen object. `ground`: of the map that the scene shows. */
export function selectedLines(map: MapFile, selection: Selection | undefined, bridges: readonly Bridge[], chosen: readonly string[] = [], ground = groundOf(map)): Line3[] {
  if (chosen.length) {
    const ids = new Set(chosen)
    return map.objects.filter(({ id }) => ids.has(id)).map((object) => ringAt([object.x, object.z], ringOf(object), ground))
  }
  if (selection?.road !== undefined) {
    const road = map.roads.find(({ id }) => id === selection.road)
    return road ? edgesOf(road, bridges, LIFT, ground) : []
  }
  const found = selection && findItem(map, selection.item)
  return found ? itemLines(found, map, bridges, ground) : []
}

/** `blue`: the selection. That one thing has blue lines, so it gets no red ones. */
export function errorLines(map: MapFile, errors: ReadonlySet<string>, bridges: readonly Bridge[], blue?: Selection, ground = groundOf(map)): Line3[] {
  const selected: { id: string } | undefined = blue?.road !== undefined ? map.roads.find(({ id }) => id === blue.road) : blue && findItem(map, blue.item)?.value
  // Each thing with the id, also when two have one id
  const bad = <T extends { id: string }>(items: readonly T[]) => items.filter((item) => errors.has(item.id) && item !== selected)
  return [
    ...bad(map.roads).flatMap((road) => edgesOf(road, bridges, LIFT, ground)),
    ...bad(map.objects).map((object) => objectLine(object, ground)),
    ...bad(map.holes).map((hole) => holeLine(hole, map, bridges, ground)),
    ...bad(map.gates).map((gate) => gateLine(gate, ground)),
    ...bad(map.walls).flatMap((wall) => wallLines(wall, ground)),
    ...bad(map.garage ? [map.garage] : []).flatMap((garage) => garageLines(garage, ground)),
  ]
}

/** The circle of the brush or of Grass around the mouse, or the road that is drawn. */
export function mouseLines({ tool, painting, grassPainting, landBrush, draft, drawing, extending, map }: EditorState, mouse: Point | undefined, ground = groundOf(map)): Line3[] {
  if (isPaintTool(tool)) return mouse ? [ringAt(mouse, (tool === 'grass' ? grassPainting : tool === 'land' ? landBrush : painting).radius, ground)] : []
  if (!isRoadTool(tool)) return []
  const end = draft.at(-1)
  // Just after a click the mouse is on the last point, and a road drawn by hand ends at the mouse already
  const points = !drawing && end && mouse && (mouse[0] !== end[0] || mouse[1] !== end[1]) ? [...draft, mouse] : [...draft]
  if (points.length < 2) return []
  // A road that gets longer is shown whole, with its new curve
  const road = map.roads.find(({ id }) => id === extending?.road)
  return extending && road ? edgesOf(extendedRoad(road, extending.end, points.slice(1)), [], LIFT, ground) : [onGround(lineOf(points).samples, ground)]
}
