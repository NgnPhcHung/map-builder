import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { Point } from '../src/curve.ts'
import { createEditor } from '../src/editor.ts'
import { askRoads, createSearch, followRoad, readRoads, toRoad } from '../src/find-roads.ts'
import type { PixelRoad } from '../src/find-roads.ts'
import type { Road } from '../src/map-file.ts'
import { createPicture } from '../src/picture-store.ts'
import { toPicture } from '../src/picture.ts'
import type { Place } from '../src/picture.ts'

const size = { width: 400, height: 200 }
const place: Place = { x: 10, z: -20, scale: 0.5, turn: 0.3 }
const pixels: Point[] = [[0, 0], [123.4, 56.7], [400, 200]]
const answer = (road: object = {}, rest: object = {}) => ({ ...size, roads: [{ route: true, width: 8.5, points: pixels, ...road }], ...rest })
const near = (a: Point, b: Point, most = 1e-6) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= most, `${a} is not ${b}`)
const flat = ([x, z]: Road['points'][number]): Point => [x, z]
const file = new Blob(['x'], { type: 'image/png' })

test('readRoads keeps the order and leaves out the width of a road', () => {
  const second = [[1, 2], [3, 4]]
  const value = { ...size, roads: [{ route: false, width: 3, points: second }, { route: true, width: 8.5, points: pixels }] }
  assert.deepEqual(readRoads(value, size), [{ route: false, points: second }, { route: true, points: pixels }])
  assert.deepEqual(readRoads({ ...size, roads: [] }, size), [])
})

test('readRoads refuses what the script does not answer', () => {
  const wrong: unknown[] = [
    null, 'text', 5, [], size, answer({}, { roads: {} }), answer({}, { roads: [null] }), answer({}, { roads: [[]] }),
    answer({}, { width: 401 }), answer({}, { height: 199 }), answer({}, { width: '400' }),
    answer({ route: 1 }), answer({ route: undefined }), answer({ points: undefined }), answer({ points: [[1, 2]] }),
    ...[[NaN, 1], [1, Infinity], [null, 1], null, ['1', 2], [1], [1, 2, 3], [-1, 0], [401, 0], [0, 201]].map((point) => answer({ points: [[1, 2], point] })),
  ]
  for (const value of wrong) assert.equal(readRoads(value, size), undefined, JSON.stringify(value))
})

const server = (t: TestContext, reply: () => Promise<Response>) => t.mock.method(globalThis, 'fetch', reply)

test('askRoads posts the picture and gives the roads', async (t) => {
  const { mock } = server(t, async () => Response.json(answer()))
  assert.deepEqual(await askRoads(file, size), [{ route: true, points: pixels }])
  assert.deepEqual(mock.calls[0].arguments, ['/find-roads', { method: 'POST', body: file }])
})

test('askRoads says why not and never throws', async (t) => {
  const cases: [() => Promise<Response>, string][] = [
    [async () => Response.json({ error: 'uv is not installed' }, { status: 500 }), 'uv is not installed'],
    [async () => { throw new TypeError('fetch failed') }, 'The road search did not answer'],
    [async () => new Response('<!doctype html>'), 'The road search did not answer'],
    [async () => Response.json({}, { status: 500 }), 'The answer of the road search cannot be read'],
    [async () => Response.json(answer({ route: 'yes' })), 'The answer of the road search cannot be read'],
  ]
  for (const [reply, text] of cases) {
    server(t, reply)
    assert.equal(await askRoads(file, size), text)
  }
})

test('toRoad: fixed widths at every scale, each point on its pixel', () => {
  for (const scale of [0.001, 0.5, 100]) {
    const at = { ...place, scale }
    const road = toRoad({ route: true, points: pixels }, at, size)
    assert.equal(road.width, 12)
    assert.equal(road.surface, 'asphalt')
    assert.equal(road.ownHeight, undefined)
    road.points.forEach((point, i) => near(toPicture(at, size, flat(point)), pixels[i]))
    const main = toRoad({ route: false, points: pixels }, at, size)
    assert.equal(main.width, 8)
    assert.notEqual(main.id, road.id)
  }
})

test('followRoad moves the points only', () => {
  const made = toRoad({ route: true, points: pixels }, place, size)
  const byHand: Road = { ...made, width: 20, surface: 'dirt', ownHeight: true, points: made.points.map(([x, z], i) => (i === 1 ? [x, z, -3] : [x, z])) }
  const to: Place = { x: -500, z: 70, scale: 4, turn: -2 }
  const moved = followRoad(byHand, size, place, to)
  assert.deepEqual({ ...moved, points: [] }, { ...byHand, points: [] })
  assert.deepEqual(moved.points.map((point) => point.slice(2)), [[], [-3], []])
  moved.points.forEach((point, i) => near(toPicture(to, size, flat(point)), pixels[i]))
})

test('1,000 small turns and moves and all of them back: at most 1 mm away', () => {
  const start = toRoad({ route: true, points: pixels }, place, size)
  const places = [place]
  for (let i = 1; i <= 1000; i++) places.push({ x: place.x + i * 0.37, z: place.z - i * 0.21, scale: 0.5, turn: place.turn + i * 0.001 })
  let road = start
  for (let i = 1; i < places.length; i++) road = followRoad(road, size, places[i - 1], places[i])
  for (let i = places.length - 1; i > 0; i--) road = followRoad(road, size, places[i], places[i - 1])
  road.points.forEach((point, i) => near(flat(point), flat(start.points[i]), 0.001))
})

// -- Search --

const view = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }
const image = () => ({ ...size, close: () => {} })
const streets = (count: number): PixelRoad[] => Array.from({ length: count }, (_, i) => ({ route: false, points: [[0, i], [10, i]] }))

/** The app as MapView builds it, with a picture loaded. */
async function searched(ask: typeof askRoads | undefined) {
  const editor = createEditor()
  const picture = createPicture(async () => image(), undefined, (found, at, from, to) => editor.placeRoads(found, (road) => followRoad(road, at, from, to)))
  await picture.load(file, view)
  return { editor, picture, search: createSearch(picture, editor, ask) }
}

/** An `ask` that answers only when `give` is called. */
function later() {
  let give: (found: PixelRoad[] | string) => void = () => {}
  const ask = () => new Promise<PixelRoad[] | string>((resolve) => { give = resolve })
  return { ask, give: (found: PixelRoad[] | string) => give(found) }
}

type Searched = Awaited<ReturnType<typeof searched>>
function onPixels({ editor, picture }: Pick<Searched, 'editor' | 'picture'>, wanted: PixelRoad[]) {
  const { loaded } = picture.getSnapshot()
  const { roads } = editor.getSnapshot().map
  assert.ok(loaded)
  assert.equal(roads.length, wanted.length)
  roads.forEach((road, i) => road.points.forEach((point, k) => near(toPicture(loaded.place, loaded.image, flat(point)), wanted[i].points[k])))
}

test('search: the found roads go on the map in one undo step, and the picture keeps their ids', async (t) => {
  const { ask, give } = later()
  const asked = t.mock.fn<typeof askRoads>(ask)
  const app = await searched(asked)
  const searching = app.search(file)
  assert.equal(app.picture.getSnapshot().message, 'Looking for roads...')
  give(streets(12))
  await searching
  assert.deepEqual(asked.mock.calls[0].arguments, [file, app.picture.getSnapshot().loaded?.image])
  assert.equal(app.picture.getSnapshot().message, '12 roads found')
  assert.deepEqual(app.picture.getSnapshot().loaded?.found, app.editor.getSnapshot().map.roads.map(({ id }) => id))
  onPixels(app, streets(12))
  app.editor.undo()
  assert.equal(app.editor.getSnapshot().map.roads.length, 0)
})

test('search: the message says what came', async () => {
  const cases: [PixelRoad[] | string, string, number][] = [
    [streets(1), '1 road found', 1],
    [streets(130), '100 roads found, 30 left out: the map has no room for more', 100],
    [[], 'No roads found. Draw them by hand.', 0],
    ['uv is not installed', 'No roads found: uv is not installed', 0],
  ]
  for (const [found, message, count] of cases) {
    const app = await searched(async () => found)
    await app.search(file)
    assert.equal(app.picture.getSnapshot().message, message)
    assert.equal(app.editor.getSnapshot().map.roads.length, count)
    assert.equal(app.picture.getSnapshot().loaded?.found?.length ?? 0, count)
    assert.equal(app.editor.getSnapshot().canUndo, count > 0)
  }
})

test('search: a second picture before the answer: the old answer adds nothing and says nothing', async () => {
  const { ask, give } = later()
  const app = await searched(ask)
  const searching = app.search(file)
  await app.picture.load(file, view)
  give(streets(3))
  await searching
  assert.equal(app.editor.getSnapshot().map.roads.length, 0)
  assert.equal(app.picture.getSnapshot().loaded?.found, undefined)
  assert.equal(app.picture.getSnapshot().message, '')
})

test('search: the picture is removed before the answer: the answer says nothing', async () => {
  for (const found of [streets(3), 'a newer picture replaced this one']) {
    const { ask, give } = later()
    const app = await searched(ask)
    const searching = app.search(file)
    app.picture.remove()
    give(found)
    await searching
    assert.equal(app.editor.getSnapshot().map.roads.length, 0)
    assert.equal(app.picture.getSnapshot().message, '')
  }
})

test('search: a new map size before the answer: the roads lie on the picture as it is then', async () => {
  const { ask, give } = later()
  const app = await searched(ask)
  const searching = app.search(file)
  app.picture.setRatio(10)
  app.picture.turn(1)
  give(streets(3))
  await searching
  onPixels(app, streets(3))
})

test('search: an answer during a drag of the picture: the roads are still on it after the drag', async () => {
  const { ask, give } = later()
  const app = await searched(ask)
  const searching = app.search(file)
  app.picture.startDrag()
  app.picture.move(1000, 2000)
  give(streets(3))
  await searching
  app.picture.move(3000, -1000)
  app.picture.endDrag()
  onPixels(app, streets(3))
})

test('search: the built app sends nothing and says so', async (t) => {
  const { mock } = server(t, async () => Response.json(answer()))
  const app = await searched(undefined)
  await app.search(file)
  assert.equal(mock.callCount(), 0)
  assert.equal(app.picture.getSnapshot().message, 'Roads are found only in the local app')
  assert.equal(app.editor.getSnapshot().map.roads.length, 0)
})

test('after a real scale the found roads are on the same picture pixels', async () => {
  const app = await searched(async () => streets(3))
  await app.search(file)
  const before = app.editor.getSnapshot().map.roads
  app.picture.addPoint([-10_000, 0])
  app.picture.addPoint([10_000, 0])
  app.picture.setDistance(1000)
  assert.notDeepEqual(app.editor.getSnapshot().map.roads, before)
  onPixels(app, streets(3))
})

test('search: undo of a new size, then another size: the roads are on the same picture pixels', async () => {
  const app = await searched(async () => streets(3))
  await app.search(file)
  app.picture.setRatio(10)
  app.editor.undo()
  app.picture.setRatio(20)
  onPixels(app, streets(3))
})

test('search: found roads that came from a reload: undo of a new size, then another size: still on their pixels', async () => {
  const app = await searched(async () => streets(3))
  await app.search(file)
  // As after a page reload: the same roads, but with points that nothing remembers
  app.editor.replaceMap(structuredClone(app.editor.getSnapshot().map))
  app.picture.setRatio(10)
  app.editor.undo()
  app.picture.setRatio(20)
  onPixels(app, streets(3))
})

test('search: another map is opened before the answer: it adds nothing and says so', async () => {
  const { ask, give } = later()
  const app = await searched(ask)
  const searching = app.search(file)
  app.editor.newMap()
  give(streets(3))
  await searching
  assert.equal(app.editor.getSnapshot().map.roads.length, 0)
  assert.equal(app.picture.getSnapshot().message, 'Another map was opened during the search. Load the picture again.')
})
