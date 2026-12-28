import assert from 'node:assert/strict'
import test from 'node:test'
import { idsInBox } from '../src/view.ts'
import type { Pixel } from '../src/view.ts'

test('the box takes the objects whose foot is inside, from any corner, and none without a place on the picture', () => {
  const objects = ['in', 'edge', 'left', 'below', 'unseen'].map((id) => ({ id, asset: 'bush', x: 0, z: 0, turn: 0, scale: 1, seed: 0 }))
  const feet: Record<string, Pixel> = { in: [20, 30], edge: [10, 50], left: [9, 30], below: [20, 51] }
  for (const [a, b] of [[[10, 20], [40, 50]], [[40, 50], [10, 20]], [[40, 20], [10, 50]]] as const) {
    assert.deepEqual(idsInBox(objects, ({ id }) => feet[id], a, b), ['in', 'edge'])
  }
})
