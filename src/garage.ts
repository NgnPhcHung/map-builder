// The garage: the house with its door zone, anywhere on the map. The door looks along its own -Z.
import type { Box, Point } from './curve.ts'
import type { Garage } from './map-file.ts'
import { areaFrom, boxInArea, shape, toWorld } from './walls.ts'
import type { Area } from './walls.ts'

// In the garage's own axes
const HOUSE: Box = { minX: -7.05, maxX: 7.05, minZ: -8.3, maxZ: 8 }
const DOOR_ZONE: Box = { minX: -7, maxX: 7, minZ: -13.5, maxZ: -8.3 }
// The house, the door zone and the drive
const FLAT_ZONE: Box = { minX: -7.05, maxX: 7.05, minZ: -16.2, maxZ: 8 }

const cornersOf = ({ minX, maxX, minZ, maxZ }: Box): Point[] => [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]]

/** The boxes where a garage stands, calculated once for each garage. */
function areaAt(boxes: Box[]): (garage: Garage) => Area {
  const known = new WeakMap<Garage, Area>()
  return (garage) => {
    let area = known.get(garage)
    if (area) return area
    area = areaFrom(boxes.map((box) => shape(cornersOf(box).map((p) => toWorld(garage, p)))))
    known.set(garage, area)
    return area
  }
}

/** Nothing can be here. */
export const garageArea = areaAt([HOUSE, DOOR_ZONE])
export const houseArea = areaAt([HOUSE])
/** The land here is at 0. */
export const flatArea = areaAt([FLAT_ZONE])

export const keepFreeCorners = (garage: Garage): Point[] => cornersOf(DOOR_ZONE).map((p) => toWorld(garage, p))

/** The middle of the house and the door zone. */
export const middleOf = (garage: Garage): Point => toWorld(garage, [0, (DOOR_ZONE.minZ + HOUSE.maxZ) / 2])

const inOwnAxes = ({ x, z, turn }: Garage, [px, pz]: Point): Point => {
  const dx = px - x, dz = pz - z
  return [dx * Math.cos(turn) - dz * Math.sin(turn), dx * Math.sin(turn) + dz * Math.cos(turn)]
}

/** For a wall touching counts too. That is tested in the garage's own axes, where its boxes are straight. */
export function wallAtGarage(garage: Garage, { shapes }: Area): boolean {
  const own = areaFrom(shapes.map(({ points }) => shape(points.map((p) => inOwnAxes(garage, p)))))
  return boxInArea(own, HOUSE) || boxInArea(own, DOOR_ZONE)
}
