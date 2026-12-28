import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Point } from '../src/curve.ts'
import { createEditor } from '../src/editor.ts'
import { exportMap } from '../src/files.ts'
import { createPicture } from '../src/picture-store.ts'
import { MAX_PICTURE_BYTES, MAX_SIDE, fitPlace, isKept, moveTo, scaleTo, toPicture, toWorld, turnTo } from '../src/picture.ts'
import type { Kept, Place } from '../src/picture.ts'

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
  assert.deepEqual(fitPlace(size, view), { x: 0, z: 0, scale: 0.45, turn: 0 })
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
  picture.addPoint([20, 0])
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
