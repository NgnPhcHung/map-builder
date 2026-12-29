// Roads found in the picture: asks the dev server, checks its answer and puts the pixels on the map.
import type { Point, RoadPoint } from './curve.ts'
import type { Editor } from './editor.ts'
import type { Road } from './map-file.ts'
import { onPicture, toPicture, toWorld } from './picture.ts'
import type { Place, Size } from './picture.ts'

export type PixelRoad = { route: boolean; points: Point[] }

const ROUTE_WIDTH = 12 // metres
const MAIN_WIDTH = 8

const NO_ANSWER = 'The road search did not answer'
const UNREADABLE = 'The answer of the road search cannot be read'

const isPoint = (value: unknown): value is Point => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)

const isRoad = (value: unknown, size: Size): value is PixelRoad =>
  typeof value === 'object' && value !== null &&
  'route' in value && typeof value.route === 'boolean' &&
  'points' in value && Array.isArray(value.points) && value.points.length >= 2 &&
  value.points.every((point) => isPoint(point) && onPicture(size, point))

/** Nothing, if it is not what the script answers for a picture of this size. */
export function readRoads(value: unknown, size: Size): PixelRoad[] | undefined {
  if (typeof value !== 'object' || value === null || !('width' in value) || !('height' in value) || !('roads' in value)) return
  const { width, height, roads } = value
  if (width !== size.width || height !== size.height || !Array.isArray(roads)) return
  if (!roads.every((road) => isRoad(road, size))) return
  return roads.map(({ route, points }) => ({ route, points }))
}

/** The roads, or a text that says why not. Never throws. */
export async function askRoads(file: Blob, size: Size): Promise<PixelRoad[] | string> {
  try {
    const response = await fetch('/find-roads', { method: 'POST', body: file })
    const answer: unknown = await response.json()
    if (!response.ok) return typeof answer === 'object' && answer !== null && 'error' in answer && typeof answer.error === 'string' ? answer.error : UNREADABLE
    return readRoads(answer, size) ?? UNREADABLE
  } catch {
    return NO_ANSWER
  }
}

// Where the picture was when these points were put on it: an undo takes the roads back, but not the picture
const placed = new WeakMap<readonly RoadPoint[], Place>()

export function toRoad({ route, points }: PixelRoad, place: Place, size: Size): Road {
  const world = points.map((point) => toWorld(place, size, point))
  placed.set(world, place)
  return { id: crypto.randomUUID(), surface: 'asphalt', width: route ? ROUTE_WIDTH : MAIN_WIDTH, points: world }
}

// No rounding: the picture can move many times, and the errors would add up
export function followRoad(road: Road, size: Size, from: Place, to: Place): Road {
  const at = placed.get(road.points) ?? from
  // Also the points as they are now: an undo brings them back, and after a reload nothing else knows their place
  placed.set(road.points, at)
  const points = road.points.map(([x, z, ...height]): RoadPoint => [...toWorld(to, size, toPicture(at, size, [x, z])), ...height])
  placed.set(points, to)
  return { ...road, points }
}

/** What the search uses of the picture. */
type SearchedPicture = {
  getSnapshot: () => { readonly loaded?: { readonly image: Size; readonly place: Place } }
  say: (message: string) => void
  setFound: (found: readonly string[]) => void
}

/** Puts the roads of the picture that was just loaded on the map. `ask` is undefined in the built app. */
export function createSearch(picture: SearchedPicture, editor: Pick<Editor, 'addRoads' | 'getSnapshot'>, ask: typeof askRoads | undefined) {
  return async (file: Blob): Promise<void> => {
    const image = picture.getSnapshot().loaded?.image
    if (!image) return
    if (!ask) return picture.say('Roads are found only in the local app')
    const { id } = editor.getSnapshot().map
    picture.say('Looking for roads...')
    const found = await ask(file, image)
    // Where the picture is now: it may have moved since the question
    const { loaded } = picture.getSnapshot()
    // Another picture, or none: this answer is not for it
    if (loaded?.image !== image) return
    if (editor.getSnapshot().map.id !== id) return picture.say('Another map was opened during the search. Load the picture again.')
    if (typeof found === 'string') return picture.say(`No roads found: ${found}`)
    if (!found.length) return picture.say('No roads found. Draw them by hand.')
    const added = editor.addRoads(found.map((road) => toRoad(road, loaded.place, image)))
    picture.setFound(added.map(({ id }) => id))
    const left = found.length - added.length
    picture.say(`${added.length} ${added.length === 1 ? 'road' : 'roads'} found${left ? `, ${left} left out: the map has no room for more` : ''}`)
  }
}
