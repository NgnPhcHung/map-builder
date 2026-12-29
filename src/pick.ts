// What a ray from the camera meets, and the place of the ground under a ray that goes straight down.
import type { Intersection, Ray, Raycaster } from 'three'
import type { Point } from './curve.ts'
import type { Selection } from './editor.ts'
import { LIMITS } from './map-file.ts'
import type { MapScene } from './scene.ts'

export type Seen = { selection: Selection; at: Point } // `at`: where the ray meets it

const PICKED = /^(things$|road:|hole:|gate:)/ // the parts of the scene: not the ground, the grass and the home
const HOLE_REACH = 0.5 // metres
const HOLE_DEPTH = 0.08 // metres: under 0.1, the step of a drag of the height arrow. The panel takes any height
const SAME_PLACE = 0.01 // metres

function selectionOf({ object, batchId }: Intersection, thingAt: MapScene['thingAt']): Selection | undefined {
  if (object.name === 'things') {
    const item = batchId === undefined ? undefined : thingAt(batchId)
    return item === undefined ? undefined : { item }
  }
  // The posts and the beam of a gate have no name of their own
  const name = object.name || (object.parent?.name ?? '')
  // An id can have a colon, so only the kind in front and the part of a road at the end are cut off
  const id = name.slice(name.indexOf(':') + 1)
  return name.startsWith('road:') ? { road: id.slice(0, id.lastIndexOf(':')) } : { item: id }
}

/** What is seen along the ray. Grass and ground are nothing. */
export function seenAt({ scene, thingAt }: MapScene, ray: Raycaster): Seen | undefined {
  // A scene that was not drawn since its last change still has old matrices
  scene.updateMatrixWorld()
  const hits = ray.intersectObjects(scene.children.filter(({ name }) => PICKED.test(name))).flatMap((hit) => {
    const selection = selectionOf(hit, thingAt)
    return selection ? [{ ...hit, selection }] : []
  })
  const [nearest] = hits
  if (!nearest) return
  let found = nearest
  if (nearest.selection.road !== undefined) {
    // A hole lies on its road, but the straight parts of a road can be a little above it. A hole much lower is covered by this road
    found =
      hits.find(({ object, distance, point }) => object.name.startsWith('hole:') && distance - nearest.distance < HOLE_REACH && nearest.point.y - point.y < HOLE_DEPTH) ??
      // Roads over each other: the one that is drawn last
      hits.filter(({ selection, distance }) => selection.road !== undefined && distance - nearest.distance <= SAME_PLACE).reduce((top, next) => (next.object.renderOrder > top.object.renderOrder ? next : top))
  }
  const { selection, point } = found
  return { selection, at: [point.x, point.z] }
}

/** The place of the ground under a ray that goes straight down. Nothing where the file cannot hold it. */
export function onGround({ origin: { x, z } }: Ray): Point | undefined {
  if (Math.max(Math.abs(x), Math.abs(z)) <= LIMITS.coordinate) return [x, z]
}
