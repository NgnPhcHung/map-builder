import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import type { Point } from '../src/curve.ts'
import { createEditor } from '../src/editor.ts'
import { exportMap } from '../src/files.ts'
import { followRoad, toRoad } from '../src/find-roads.ts'
import { createKeyDrag, createPicture } from '../src/picture-store.ts'
import { MAX_PICTURE_BYTES, MAX_SIDE, fitPlace, isKept, moveTo, ratioOf, scaleTo, toPicture, toWorld, turnTo, viewOf } from '../src/picture.ts'
import type { Kept, Place } from '../src/picture.ts'
import { createTopView } from '../src/top-view.ts'

const size = { width: 400, height: 200 }
const place: Place = { x: 10, z: -20, scale: 0.5, turn: 0 }
const view = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }
const near = (a: Point, b: Point) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `${a} is not ${b}`)
const png = (bytes = 'x') => new Blob([bytes], { type: 'image/png' })
const image = (width = 400, height = 200) => ({ width, height, close: () => {} })

test('picture to world and back; right is +X and down is +Z', () => {
  near(toWorld(place, size, [200, 100]), [10, -20])
  near(toWorld(place, size, [400, 100]), [110, -20])
  near(toWorld(place, size, [200, 200]), [10, 30])
  const turned = turnTo(place, Math.PI / 2)
  near(toWorld(turned, size, [400, 100]), [10, -120])
  near(toPicture(turned, size, toWorld(turned, size, [13, 177])), [13, 177])
})

test('scale from two points, also turned; the first point stays', () => {
  const a: Point = [30, 40], b: Point = [330, 140]
  for (const turn of [0, 1.1, -2.5]) {
    const from = turnTo(place, turn)
    const next = scaleTo(from, size, a, b, 42)
    assert.ok(typeof next !== 'string')
    near(toWorld(next, size, a), toWorld(from, size, a))
    const [p, q] = [toWorld(next, size, a), toWorld(next, size, b)]
    assert.ok(Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - 42) < 1e-9)
    assert.equal(next.turn, from.turn)
  }
})

test('refused input, move, turn and first place', () => {
  assert.equal(typeof scaleTo(place, size, [1, 1], [5, 1], 10), 'string')
  for (const metres of [0, -1, NaN, Infinity, 1e9]) assert.equal(typeof scaleTo(place, size, [0, 0], [100, 0], metres), 'string')
  assert.deepEqual(moveTo(place, 1, 2), { ...place, x: 1, z: 2 })
  assert.equal(moveTo(place, NaN, 2), place)
  assert.equal(turnTo(place, NaN), place)
  assert.ok(Math.abs(turnTo(place, 3 * Math.PI / 2).turn + Math.PI / 2) < 1e-9)
  assert.deepEqual(fitPlace(size, view, 5), { x: 0, z: 0, scale: 125, turn: 0 })
  assert.ok(isKept({ place, first: place, opacity: 0.5, shown: true }))
  assert.equal(isKept({ place: { ...place, scale: 0 }, first: place, opacity: 0.5, shown: true }), false)
})

test('a wrong file changes nothing', async () => {
  let next = image(MAX_SIDE + 1, 10)
  const picture = createPicture(async (blob) => {
    if ((await blob.text()) === 'broken') throw new Error('no')
    return next
  })
  await picture.load(png(), view)
  assert.equal(picture.getSnapshot().loaded, undefined)
  next = image()
  await picture.load(png(), view)
  const before = picture.getSnapshot().loaded
  assert.ok(before)
  for (const wrong of [new Blob(['<svg/>'], { type: 'image/svg+xml' }), png('broken'), png('x'.repeat(MAX_PICTURE_BYTES + 1))]) {
    await picture.load(wrong, view)
    assert.match(picture.getSnapshot().message, /^Not loaded: /)
    assert.equal(picture.getSnapshot().loaded, before)
  }
})

test('the picture is stored, and never touches the map or the file', async () => {
  const editor = createEditor()
  const map = editor.getSnapshot().map
  const file = exportMap(map, []).text
  const saved: [Kept | undefined, boolean][] = []
  const picture = createPicture(async () => image(), async (kept, blob) => void saved.push([kept, blob !== undefined]))
  await picture.load(png(), view)
  editor.setTool('picture')
  assert.equal(editor.press([0, 0], 1, 1), 'done')
  picture.startDrag()
  picture.move(5, 5)
  picture.move(6, 6)
  picture.endDrag()
  picture.turn(1)
  picture.addPoint([0, 0])
  picture.addPoint([2000, 0])
  picture.setDistance(-1)
  picture.setDistance(30)
  assert.equal(saved.length, 4)
  assert.deepEqual(saved.map(([, blob]) => blob), [true, false, false, false])
  picture.reset()
  assert.deepEqual(picture.getSnapshot().loaded?.place, saved[0][0]?.place)
  picture.remove()
  assert.equal(saved.at(-1)?.[0], undefined)
  assert.equal(editor.getSnapshot().map, map)
  assert.equal(editor.getSnapshot().canUndo, false)
  assert.equal(exportMap(editor.getSnapshot().map, []).text, file)
  assert.deepEqual(Object.keys(JSON.parse(file ?? '{}')), ['version', 'id', 'gates', 'roads', 'objects', 'walls', 'holes'])
})

// -- Map size and found roads --

type Stored = ReturnType<typeof createPicture<ReturnType<typeof image>>>
const loadedOf = ({ getSnapshot }: Stored) => {
  const { loaded } = getSnapshot()
  assert.ok(loaded)
  return loaded
}
const TOO_LONG = 'Roads can be 300000 m long together'

/** A picture whose `follow` only notes its calls, and answers `why`. */
function noted(why?: string) {
  const calls: { found: readonly string[]; from: Place; to: Place }[] = []
  const saved: Kept[] = []
  const picture = createPicture(async () => image(), async (kept) => void (kept && saved.push(kept)), (found, _, from, to) => {
    calls.push({ found, from, to })
    return why
  })
  return { picture, calls, saved }
}

/** A picture whose found roads are in a real editor, as in the app. */
function withEditor() {
  const editor = createEditor()
  const saved: Kept[] = []
  const picture = createPicture(async () => image(), async (kept) => void (kept && saved.push(kept)), (found, at, from, to) => editor.placeRoads(found, (road) => followRoad(road, at, from, to)))
  return { editor, picture, saved }
}

test('load says whether this file is now the picture', async () => {
  const picture = createPicture(async () => image())
  assert.equal(await picture.load(new Blob(['<svg/>'], { type: 'image/svg+xml' }), view), false)
  const first = picture.load(png(), view)
  const second = picture.load(png(), view)
  assert.deepEqual(await Promise.all([first, second]), [false, true])
})

test('each change of the place is told to follow once, and no other change', async () => {
  const { picture, calls } = noted()
  await picture.load(png(), view)
  picture.setFound(['a', 'b'])
  picture.addPoint([-1000, 0])
  picture.addPoint([1000, 0])
  for (const change of [() => picture.move(5, 5), () => picture.turn(1), () => picture.setDistance(1000), () => picture.reset()]) {
    const from = loadedOf(picture).place
    calls.length = 0
    change()
    assert.deepEqual(calls, [{ found: ['a', 'b'], from, to: loadedOf(picture).place }])
  }
  // A call without a move would still be an undo step
  calls.length = 0
  picture.reset()
  picture.move(loadedOf(picture).place.x, loadedOf(picture).place.z)
  picture.setOpacity(0.2)
  picture.setShown(false)
  assert.deepEqual(calls, [])
})

test('a drag is told to follow once, at its end, with the place from before it', async () => {
  const { picture, calls } = noted()
  await picture.load(png(), view)
  const before = loadedOf(picture).place
  picture.startDrag()
  picture.move(5, 5)
  picture.move(6, 6)
  picture.turn(1)
  assert.deepEqual(calls, [])
  picture.endDrag()
  assert.deepEqual(calls, [{ found: [], from: before, to: loadedOf(picture).place }])
  picture.startDrag()
  picture.endDrag()
  picture.endDrag()
  assert.equal(calls.length, 1)
})

test('follow answers a text: the picture stays, and the message is that text', async () => {
  const { picture, saved } = noted(TOO_LONG)
  await picture.load(png(), view)
  picture.addPoint([-1000, 0])
  picture.addPoint([1000, 0])
  const before = loadedOf(picture)
  for (const change of [() => picture.move(5, 5), () => picture.turn(1), () => picture.setDistance(1000), () => picture.setRatio(10)]) {
    picture.say('')
    change()
    assert.equal(loadedOf(picture), before)
    assert.equal(picture.getSnapshot().message, TOO_LONG)
  }
  assert.equal(saved.length, 1)
  // The refused map size is not the one of the next picture
  await picture.load(png(), view)
  assert.equal(ratioOf(loadedOf(picture)), 5)
})

test('follow answers a text at the end of a drag: the picture goes back', async () => {
  const { picture, saved } = noted(TOO_LONG)
  await picture.load(png(), view)
  const before = loadedOf(picture).place
  picture.startDrag()
  picture.move(5, 5)
  assert.equal(loadedOf(picture).place.x, 5)
  picture.endDrag()
  assert.deepEqual(loadedOf(picture).place, before)
  assert.equal(picture.getSnapshot().message, TOO_LONG)
  assert.deepEqual(saved.at(-1)?.place, before)
})

test('remove keeps the roads on the map, and a new picture starts with no found roads', async () => {
  const { editor, picture } = withEditor()
  await picture.load(png(), view)
  const road = toRoad({ route: true, points: [[0, 0], [400, 200]] }, loadedOf(picture).place, size)
  picture.setFound(editor.addRoads([road]).map(({ id }) => id))
  const { map } = editor.getSnapshot()
  assert.equal(map.roads.length, 1)
  picture.remove()
  assert.equal(editor.getSnapshot().map, map)
  await picture.load(png(), view)
  assert.equal(loadedOf(picture).found, undefined)
  picture.setFound([road.id])
  await picture.load(png(), view)
  assert.equal(loadedOf(picture).found, undefined)
  picture.move(5000, 5000)
  assert.equal(editor.getSnapshot().map, map)
})

test('a stored record: found and ratio may be missing, and must be right if they are there', () => {
  const kept = { place, first: place, opacity: 0.5, shown: true }
  for (const good of [{}, { found: [], ratio: 1 }, { found: ['a', 'b'], ratio: 1000 }, { found: undefined, ratio: undefined }]) assert.ok(isKept({ ...kept, ...good }))
  const wrong = [{ found: 'a' }, { found: [1] }, { found: ['a', null] }, { found: {} }, { found: null }, { ratio: 0.5 }, { ratio: 1001 }, { ratio: NaN }, { ratio: '5' }, { ratio: null }]
  for (const bad of wrong) assert.equal(isKept({ ...kept, ...bad }), false, JSON.stringify(bad))
})

test('a new picture: its long side is 250,000 m / ratio, in the middle of the view', async () => {
  let next = image()
  const picture = createPicture(async () => next)
  const aside = { minX: 0, maxX: 200, minZ: 100, maxZ: 300 }
  await picture.load(png(), aside)
  assert.deepEqual(loadedOf(picture).place, { x: 100, z: 200, scale: 50_000 / 400, turn: 0 })
  assert.deepEqual(loadedOf(picture).first, loadedOf(picture).place)
  assert.equal(ratioOf(loadedOf(picture)), 5)
  picture.setRatio(20)
  next = image(200, 800)
  await picture.load(png(), aside)
  assert.deepEqual(loadedOf(picture).place, { x: 100, z: 200, scale: 12_500 / 800, turn: 0 })
  picture.remove()
  await picture.load(png(), aside)
  assert.equal(ratioOf(loadedOf(picture)), 20)
})

test('map size from 5 to 10: half the size round the middle, and "Reset place" keeps the size', async () => {
  const { picture, calls } = noted()
  await picture.load(png(), view)
  picture.move(300, -400)
  picture.turn(1)
  const { place: was, first } = loadedOf(picture)
  calls.length = 0
  picture.setRatio(10)
  assert.deepEqual(loadedOf(picture).place, { ...was, scale: was.scale / 2 })
  assert.deepEqual(loadedOf(picture).first, { ...first, scale: first.scale / 2 })
  assert.equal(ratioOf(loadedOf(picture)), 10)
  assert.equal(calls.length, 1)
  picture.reset()
  assert.equal(loadedOf(picture).place.scale, first.scale / 2)
})

test('a map size outside 1 to 1000 changes nothing', async () => {
  const { picture, calls } = noted()
  await picture.load(png(), view)
  const before = loadedOf(picture)
  for (const ratio of [0, -1, NaN, 0.5, 1001]) {
    picture.say('')
    picture.setRatio(ratio)
    assert.equal(loadedOf(picture), before)
    assert.equal(picture.getSnapshot().message, 'Map size must be from 1 to 1000')
  }
  assert.deepEqual(calls, [])
  for (const ratio of [1, 2.5, 1000]) {
    picture.setRatio(ratio)
    assert.equal(ratioOf(loadedOf(picture)), ratio)
    assert.equal(picture.getSnapshot().message, '')
  }
})

test('a map size that would leave the picture too large to store is refused', async () => {
  const { picture, saved } = noted()
  await picture.load(png(), view)
  picture.addPoint([-1000, 0])
  picture.addPoint([1000, 0])
  picture.setDistance(80_000) // the largest scale
  const before = loadedOf(picture)
  picture.setRatio(1)
  assert.equal(loadedOf(picture), before)
  assert.equal(picture.getSnapshot().message, 'This map size makes the picture too small or too large')
  // "Reset place" goes to a place that can still be stored
  picture.setRatio(1000)
  picture.setRatio(5)
  assert.ok(isKept(saved.at(-1)))
})

test('"Set scale" at map size 1 : 5 puts a real distance 5 times smaller on the map', async () => {
  const picture = createPicture(async () => image())
  await picture.load(png(), view)
  picture.addPoint([-10_000, 0])
  picture.addPoint([10_000, 0])
  const points = picture.getSnapshot().points
  picture.setDistance(1000)
  const [p, q] = points.map((pixel) => toWorld(loadedOf(picture).place, size, pixel))
  assert.ok(Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - 200) < 1e-9)
  assert.equal(picture.getSnapshot().message, 'Scale set: 1000 m in real life are 200 m on the map.')
})

test('a stored picture without a map size opens at the same place and size, as 1 : 1', async () => {
  const picture = createPicture(async () => image())
  await picture.restore(png(), { place, first: place, opacity: 0.6, shown: true })
  assert.deepEqual(loadedOf(picture).place, place)
  assert.equal(ratioOf(loadedOf(picture)), 1)
  picture.addPoint([-40, -20])
  picture.addPoint([60, -20])
  picture.setDistance(1000)
  assert.equal(picture.getSnapshot().message, 'Scale set: the two points are 1000 m apart.')
  // Its map size was never chosen, so a new picture starts with 5
  await picture.load(png(), view)
  assert.equal(ratioOf(loadedOf(picture)), 5)
})

test('the map size and the found roads are stored, and come back', async () => {
  const { picture, saved } = noted()
  await picture.load(png(), view)
  picture.setFound(['a'])
  picture.setRatio(20)
  const kept = saved.at(-1)
  assert.ok(isKept(kept))
  assert.deepEqual([kept.found, kept.ratio], [['a'], 20])
  const again = createPicture(async () => image())
  await again.restore(png(), kept)
  assert.deepEqual(loadedOf(again).found, ['a'])
  await again.load(png(), view)
  assert.equal(ratioOf(loadedOf(again)), 20)
})

test('a map size that needs more than 300 km of roads is refused; the map, undo and the picture stay', async () => {
  const { editor, picture } = withEditor()
  await picture.load(png(), view)
  const across = (y: number) => toRoad({ route: false, points: [[0, y], [400, y]] }, loadedOf(picture).place, size)
  picture.setFound(editor.addRoads([across(50), across(150)]).map(({ id }) => id))
  const { map } = editor.getSnapshot()
  const loaded = loadedOf(picture)
  picture.setRatio(1)
  assert.equal(picture.getSnapshot().message, TOO_LONG)
  assert.equal(editor.getSnapshot().map, map)
  assert.equal(loadedOf(picture), loaded)
  // Only the step of the roads themselves
  editor.undo()
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('after an upload the camera shows the whole picture, also a very large one in a narrow window', () => {
  const large: Place = { x: 300, z: -400, scale: 625, turn: 0 } // 250 km on 400 px
  const corners: Point[] = [[0, 0], [400, 200]]
  for (const [width, height] of [[1200, 600], [600, 900]]) {
    const top = createTopView(null, viewOf(large, size, width, height))
    top.resize(width / height)
    top.camera.updateMatrixWorld()
    for (const corner of corners) {
      const [x, z] = toWorld(large, size, corner)
      const seen = new Vector3(x, 0, z).project(top.camera)
      // All of it, with a bit around it
      assert.ok(Math.abs(Math.max(Math.abs(seen.x), Math.abs(seen.y)) - 0.9) < 1e-6, `${seen.x}, ${seen.y}`)
    }
  }
  assert.ok(Number.isFinite(viewOf(large, size, 0, 0).metres))
})

// -- A drag, also by the arrow keys --

/** A loaded picture with one found road on it. `onPicture`: the road is still on the same picture pixels. */
async function withRoad() {
  const app = withEditor()
  await app.picture.load(png(), view)
  const pixels: Point[] = [[100, 50], [300, 150]]
  const [road] = app.editor.addRoads([toRoad({ route: true, points: pixels }, loadedOf(app.picture).place, size)])
  app.picture.setFound([road.id])
  app.saved.length = 0
  const roads = () => app.editor.getSnapshot().map.roads
  const onPixels = () => roads()[0].points.forEach(([x, z], i) => near(toPicture(loadedOf(app.picture).place, size, [x, z]), pixels[i]))
  /** The move of the roads is the newest step, and the step that added them is the only one before it. */
  const oneStep = () => {
    app.editor.undo()
    assert.deepEqual(roads(), [road])
    app.editor.undo()
    assert.deepEqual([roads(), app.editor.getSnapshot().canUndo], [[], false])
  }
  return { ...app, road, roads, onPixels, oneStep, keys: createKeyDrag(app.picture) }
}

test('many moves of one drag are one undo step of the real editor, and the roads lie on the picture at its end', async () => {
  const app = await withRoad()
  app.picture.startDrag()
  for (let i = 1; i <= 300; i++) app.picture.move(i * 10, -i)
  app.picture.endDrag()
  app.onPixels()
  app.oneStep()
})

test('startDrag says whether this call started the drag; a second one does not move its start', async () => {
  const app = await withRoad()
  assert.equal(app.picture.startDrag(), true)
  app.picture.move(500, 0)
  assert.equal(app.picture.startDrag(), false)
  app.picture.endDrag()
  app.onPixels()
  app.picture.remove()
  assert.equal(app.picture.startDrag(), false)
})

test('one tap of an arrow key: the picture moves, the roads go in one undo step, and it is stored', async () => {
  const app = await withRoad()
  const { x, z } = loadedOf(app.picture).place
  app.keys.press('arrowright', 0.1, 0)
  app.keys.release('arrowright')
  assert.deepEqual([loadedOf(app.picture).place.x, loadedOf(app.picture).place.z], [x + 0.1, z])
  assert.equal(app.saved.length, 1)
  app.onPixels()
  app.oneStep()
})

test('a held arrow key is one drag, until the last arrow is up', async () => {
  const app = await withRoad()
  const { x, z } = loadedOf(app.picture).place
  for (let i = 0; i < 250; i++) app.keys.press('arrowright', 1, 0)
  app.keys.press('arrowdown', 0, 1)
  app.keys.release('arrowright')
  app.keys.press('arrowdown', 0, 1)
  // Still held: nothing is stored, and the roads wait
  assert.equal(app.saved.length, 0)
  assert.deepEqual(app.roads(), [app.road])
  app.keys.release('arrowdown')
  app.keys.release('arrowdown')
  app.keys.release('shift')
  assert.deepEqual([loadedOf(app.picture).place.x, loadedOf(app.picture).place.z], [x + 250, z + 2])
  assert.equal(app.saved.length, 1)
  app.onPixels()
  app.oneStep()
})

test('the end of a hold of the arrow keys: the step is done, and a later key up does nothing', async () => {
  const app = await withRoad()
  app.keys.press('arrowleft', -5, 0)
  app.keys.press('arrowup', 0, -5)
  app.keys.end()
  assert.equal(app.saved.length, 1)
  app.onPixels()
  app.keys.release('arrowleft')
  app.keys.release('arrowup')
  app.keys.end()
  assert.equal(app.saved.length, 1)
  app.oneStep()
})

test('arrow keys during a drag of the mouse do not end it, and do not start a second one', async () => {
  const app = await withRoad()
  app.picture.startDrag()
  app.picture.move(100, 100)
  app.keys.press('arrowright', 1, 0)
  app.keys.release('arrowright')
  app.keys.press('arrowright', 1, 0)
  app.keys.end()
  app.picture.move(200, 200)
  assert.equal(app.saved.length, 0)
  assert.deepEqual(app.roads(), [app.road])
  app.picture.endDrag()
  assert.equal(app.saved.length, 1)
  app.onPixels()
  app.oneStep()
})

test('a key that stays held after a drag of the mouse starts its own drag', async () => {
  const app = await withRoad()
  app.picture.startDrag()
  app.keys.press('arrowright', 1, 0)
  app.picture.endDrag()
  app.saved.length = 0
  app.keys.press('arrowright', 1, 0)
  app.keys.press('arrowright', 1, 0)
  assert.equal(app.saved.length, 0)
  app.keys.release('arrowright')
  assert.equal(app.saved.length, 1)
  app.onPixels()
})

test('the arrow keys move no hidden picture', async () => {
  const app = await withRoad()
  app.picture.setShown(false)
  app.saved.length = 0
  const { place } = loadedOf(app.picture)
  app.keys.press('arrowright', 1, 0)
  app.keys.release('arrowright')
  assert.equal(loadedOf(app.picture).place, place)
  assert.equal(app.saved.length, 0)
  assert.equal(app.picture.startDrag(), true)
})
