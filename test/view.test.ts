import assert from 'node:assert/strict'
import test from 'node:test'
import { idsInBox, inPicture, middleOfBox, startOf } from '../src/view.ts'
import type { Pixel } from '../src/view.ts'

test('the box takes the objects whose foot is inside, from any corner, and none without a place on the picture', () => {
  const objects = ['in', 'edge', 'left', 'below', 'unseen'].map((id) => ({ id, asset: 'bush', x: 0, z: 0, turn: 0, scale: 1, seed: 0 }))
  const feet: Record<string, Pixel> = { in: [20, 30], edge: [10, 50], left: [9, 30], below: [20, 51] }
  for (const [a, b] of [[[10, 20], [40, 50]], [[40, 50], [10, 20]], [[40, 20], [10, 50]]] as const) {
    assert.deepEqual(idsInBox(objects, ({ id }) => feet[id], a, b), ['in', 'edge'])
  }
})

test('a place outside the picture goes to its nearest edge', () => {
  const picture = { clientWidth: 800, clientHeight: 600 }
  assert.deepEqual([[100, 700], [-20, 50], [900, -5], [800, 600]].map(([x, y]) => inPicture([x, y], picture)), [[100, 600], [0, 50], [800, 0], [800, 600]])
})

test('the middle for a box shows all of it, and is never nearer than asked', () => {
  const box = { minX: 0, maxX: 10, minZ: 0, maxZ: 20 }
  assert.deepEqual(middleOfBox(box, 800, 480), { at: [5, 10], metres: 24 })
  assert.deepEqual(middleOfBox(box, 800, 480, 40, 8), { at: [5, 10], metres: 60 })
})

test('the map opens on the middle of the garage, and without one on 0, 0', () => {
  assert.deepEqual(startOf(undefined), { at: [0, 0], metres: 100 })
  assert.deepEqual(startOf({ id: 'garage', x: 8, z: 21.5, turn: 0 }), { at: [8, 18.75], metres: 100 })
  const { at } = startOf({ id: 'garage', x: 5000, z: -3000, turn: Math.PI / 2 })
  assert.ok(Math.hypot(at[0] - 4997.25, at[1] + 3000) < 1e-6, at.join())
})
