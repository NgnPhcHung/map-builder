import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSETS } from '../src/assets.ts'
import { TREE_LEAN, bodyOf, spacing } from '../src/brush.ts'
import type { Density } from '../src/brush.ts'
import { distanceToRoad, lineOf } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import { familyOf } from '../src/items.ts'
import { LIMITS, readMap, roadUnder, touchesGarage } from '../src/map-file.ts'
import type { MapFile, MapObject } from '../src/map-file.ts'

const seeded = (seed = 1) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const road: MapFile['roads'][number] = { id: 'r', surface: 'asphalt', width: 10, points: [[-60, 0], [60, 0]] }
const start = (patch: Partial<MapFile> = {}, group: 'tree' | 'rock' | 'bush' | 'small' = 'tree', density: Density = 'normal', radius = 25) => {
  const editor = createEditor({ ...emptyMap(), roads: [road], ...patch }, seeded())
  editor.setTool('brush')
  editor.setBrush({ group, density, radius })
  return editor
}
const objects = (editor: Editor) => editor.getSnapshot().map.objects
/** Over the road, the zone and the house. */
const stroke = (editor: Editor, erase = false) => {
  editor.press([8, -10], 1, 0, erase)
  for (let z = -8; z <= 30; z += 2) editor.paintTo([8, z])
  editor.endDrag()
}
const spaced = (list: MapObject[], density: Density) => {
  for (let i = 0; i < list.length; i++) {
    for (let k = i + 1; k < list.length; k++) {
      const a = list[i], b = list[k]
      const apart = spacing(bodyOf(a.asset, a.scale)!, bodyOf(b.asset, b.scale)!, density)
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= apart)
    }
  }
}

test('every group and density: valid map, off the road and the garage, spaced, also after a second stroke', () => {
  for (const group of ['tree', 'rock', 'bush', 'small'] as const) {
    for (const density of ['thin', 'normal', 'dense'] as const) {
      const editor = start({}, group, density)
      stroke(editor)
      const first = objects(editor).length
      stroke(editor)
      assert.ok(first > 0 && objects(editor).length < first * 2.5, `${group} ${density}`)
      spaced(objects(editor), density)
      assert.ok(readMap(editor.getSnapshot().map).problems.every(({ level }) => level !== 'error'))
      for (const { asset, x, z, scale } of objects(editor)) {
        const known = ASSETS.get(asset)!
        assert.equal(known.group, group)
        assert.ok(scale >= known.minScale && scale <= known.maxScale)
        assert.ok(!touchesGarage([x, z], known.radius * scale))
        assert.ok(!roadUnder([x, z], known.radius * scale, [{ half: 5, line: lineOf(road.points) }]))
        if (known.crown) assert.ok(distanceToRoad([x, z], lineOf(road.points)) > 5 + known.crown * scale + TREE_LEAN)
      }
    }
  }
})

test('with gates the garage can be painted', () => {
  const gate = { x: 0, z: 0, height: 0, turn: 0, width: 10 }
  const editor = start({ gates: [{ id: 'a', ...gate }, { id: 'b', ...gate }] }, 'small')
  stroke(editor)
  assert.ok(objects(editor).some(({ x, z }) => touchesGarage([x, z], 0)))
})

test('one stroke is one undo step, also when the tool changes; Escape removes it', () => {
  const editor = start()
  stroke(editor)
  const count = objects(editor).length
  editor.undo()
  assert.equal(objects(editor).length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.redo()
  assert.equal(objects(editor).length, count)

  editor.press([-40, -30], 1, 0)
  editor.paintTo([-30, -30])
  assert.ok(objects(editor).length > count)
  editor.escape()
  assert.equal(objects(editor).length, count)
  editor.paintTo([-20, -30])
  assert.equal(objects(editor).length, count)

  editor.press([-40, -30], 1, 0)
  editor.setTool('select')
  editor.paintTo([0, -60])
  editor.undo()
  assert.equal(objects(editor).length, count)
})

test('only the kinds of the mix; the last kind stays on', () => {
  const editor = start({}, 'rock')
  const [keep, ...others] = editor.getSnapshot().brush.kinds
  for (const kind of others) editor.toggleKind(kind)
  editor.toggleKind(keep)
  assert.deepEqual(editor.getSnapshot().brush.kinds, [keep])
  stroke(editor)
  assert.ok(objects(editor).length > 0 && objects(editor).every(({ asset }) => familyOf(asset) === keep))
})

test('the object limit stops the stroke with a message', () => {
  const far = Array.from({ length: LIMITS.objects - 3 }, (_, i) => ({ id: `${i}`, asset: 'Tree_Pine', x: 1000, z: 1000, turn: 0, scale: 1, seed: 0 }))
  const editor = start({ objects: far })
  stroke(editor)
  assert.equal(objects(editor).length, LIMITS.objects)
  assert.match(editor.getSnapshot().notice, /No more than/)
})

test('the eraser removes only the painted group', () => {
  const editor = start({}, 'small')
  stroke(editor)
  const small = objects(editor).length
  editor.setBrush({ group: 'rock' })
  stroke(editor)
  const all = objects(editor).length
  stroke(editor, true)
  assert.equal(objects(editor).length, small)
  editor.undo()
  assert.equal(objects(editor).length, all)
})

test('the same random function gives the same objects', () => {
  const run = () => {
    const editor = start()
    stroke(editor)
    return objects(editor).map(({ id: _, ...rest }) => rest)
  }
  assert.deepEqual(run(), run())
})
