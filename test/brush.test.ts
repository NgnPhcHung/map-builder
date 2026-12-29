import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSETS } from '../src/assets.ts'
import { ROW_GAP, TREE_LEAN, bodyOf, spacing } from '../src/brush.ts'
import type { Density } from '../src/brush.ts'
import { distanceToRoad, lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import { garageArea } from '../src/garage.ts'
import { familyOf } from '../src/items.ts'
import { LIMITS, readMap, roadUnder } from '../src/map-file.ts'
import type { Garage, MapFile, MapObject } from '../src/map-file.ts'
import { areaOf, circleInArea } from '../src/walls.ts'

const seeded = (seed = 1) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const road: MapFile['roads'][number] = { id: 'r', surface: 'asphalt', width: 10, points: [[-60, 0], [60, 0]] }
const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const atGarage = (at: Point, radius: number, garage: Garage = TODAY) => circleInArea(garageArea(garage), at, radius)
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
      const editor = start({ garage: TODAY }, group, density)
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
        assert.ok(!atGarage([x, z], known.radius * scale))
        assert.ok(!roadUnder([x, z], known.radius * scale, [{ half: 5, line: lineOf(road.points) }]))
        if (known.crown) assert.ok(distanceToRoad([x, z], lineOf(road.points)) > 5 + known.crown * scale + TREE_LEAN)
      }
    }
  }
})

test('with gates there is no garage, and its old place can be painted', () => {
  const gate = { x: 0, z: 0, height: 0, turn: 0, width: 10 }
  const editor = start({ gates: [{ id: 'a', ...gate }, { id: 'b', ...gate }] }, 'small')
  stroke(editor)
  assert.ok(objects(editor).some(({ x, z }) => atGarage([x, z], 0)))
})

test('nothing is put on a turned, far garage; without a garage the ground is free', () => {
  const garage: Garage = { id: 'garage', x: 5000, z: -3000, turn: 0.5 }
  const sweep = (editor: Editor) => {
    editor.press([4975, -3000], 1, 0)
    for (let x = 4975; x <= 5025; x += 2) editor.paintTo([x, -3000])
    editor.endDrag()
  }
  const editor = start({ garage }, 'small', 'dense')
  sweep(editor)
  assert.ok(objects(editor).length > 0)
  for (const { asset, x, z, scale } of objects(editor)) assert.ok(!atGarage([x, z], ASSETS.get(asset)!.radius * scale, garage))
  const bare = start({}, 'small', 'dense')
  sweep(bare)
  assert.ok(objects(bare).some(({ x, z }) => atGarage([x, z], 0, garage)))
  // Today's place is free: no rule still looks there
  const today = start({ garage }, 'small', 'dense')
  stroke(today)
  assert.ok(objects(today).some(({ x, z }) => atGarage([x, z], 0)))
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

// -- Row --

const row = (patch: Partial<MapFile> = {}, gap = 5, group: 'tree' | 'rock' = 'tree') => {
  const editor = start(patch, group)
  editor.setTool('row')
  editor.setRowGap(gap)
  return editor
}
const places = (editor: Editor) => objects(editor).map(({ x, z }) => [Math.round(x * 1e6) / 1e6, Math.round(z * 1e6) / 1e6])
const pull = (editor: Editor, from: [number, number], to: [number, number]) => {
  editor.press(from, 1, 0)
  editor.paintTo(to)
  editor.endDrag()
}

test('a row of 30 m with a gap of 5 m has 7 objects, at 0, 5, … 30 m, of the kinds of the mix', () => {
  const editor = row()
  pull(editor, [-15, -60], [15, -60])
  assert.deepEqual(places(editor), [-15, -10, -5, 0, 5, 10, 15].map((x) => [x, -60]))
  assert.ok(objects(editor).every(({ asset }) => editor.getSnapshot().brush.kinds.includes(familyOf(asset))))
  // Along a slanted line too
  const slanted = row()
  pull(slanted, [-40, -70], [-22, -46])
  assert.deepEqual(places(slanted), Array.from({ length: 7 }, (_, n) => [-40 + 3 * n, -70 + 4 * n]))
})

test('a shorter or a turned line keeps the looks, and the first ones keep their place', () => {
  const editor = row()
  editor.press([-15, -60], 1, 0)
  editor.paintTo([15, -60])
  const long = objects(editor)
  editor.paintTo([1, -60])
  assert.deepEqual(objects(editor), long.slice(0, 4))
  editor.paintTo([15, -60])
  assert.deepEqual(objects(editor), long)
  editor.paintTo([-15, -90])
  assert.deepEqual(objects(editor).map(({ x: _, z: __, ...look }) => look), long.map(({ x: _, z: __, ...look }) => look))
})

test('a row leaves a place empty on a road, a wall, another trunk and the garage place; the others do not move', () => {
  const wall = { id: 'w', asset: 'Wall_Stone', x: 40, z: -40, turn: Math.PI / 2, pieces: ['Straight', 'Straight'] }
  const trunk = { id: 't', asset: 'Tree_Banyan', x: -40, z: -30, turn: 0, scale: 1, seed: 0 }
  const editor = row({ walls: [wall], objects: [trunk], garage: TODAY }, 2)
  for (const x of [-40, 8, 40]) pull(editor, [x, -50], [x, 50])
  const added = objects(editor).slice(1)
  for (const { asset, x, z, scale } of added) {
    const { r, crown } = bodyOf(asset, scale)!
    assert.ok((z + 50) % 2 === 0, 'the distance stays equal')
    assert.ok(distanceToRoad([x, z], lineOf(road.points)) > 5 + crown + TREE_LEAN)
    assert.ok(!circleInArea(areaOf(wall), [x, z], crown + TREE_LEAN))
    assert.ok(Math.hypot(x - trunk.x, z - trunk.z) >= r + bodyOf(trunk.asset, trunk.scale)!.r)
    assert.ok(!atGarage([x, z], r))
  }
  assert.ok(added.length > 60 && added.length < 3 * 51 - 15)
  for (const [atX, atZ] of [[trunk.x, trunk.z], [wall.x, wall.z], [-40, 0], [8, 20]]) assert.ok(!added.some(({ x, z }) => x === atX && z === atZ))
})

test('the things of one row do not stand in each other', () => {
  const editor = row({}, 1, 'rock')
  pull(editor, [-40, -60], [40, -60])
  assert.ok(objects(editor).length > 20 && objects(editor).length < 81)
  objects(editor).forEach((a, i) => {
    for (const b of objects(editor).slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= bodyOf(a.asset, a.scale)!.r + bodyOf(b.asset, b.scale)!.r)
  })
})

test('press, moves and release are one undo step; Escape in the middle takes all back', () => {
  const editor = row()
  editor.press([-15, -60], 1, 0)
  for (let x = -14; x <= 15; x++) editor.paintTo([x, -60])
  assert.equal(objects(editor).length, 7)
  assert.equal(editor.isDragging(), true)
  editor.endDrag()
  assert.equal(editor.isDragging(), false)
  editor.undo()
  assert.equal(objects(editor).length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)

  editor.press([-15, -80], 1, 0)
  editor.paintTo([15, -80])
  editor.escape()
  assert.equal(objects(editor).length, 0)
  editor.paintTo([20, -80])
  assert.equal(objects(editor).length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
  assert.equal(editor.getSnapshot().tool, 'row')
})

test('undo in the middle of a row gives the map from before it, and the row does not go on', () => {
  const editor = row()
  pull(editor, [-15, -60], [15, -60])
  const before = editor.getSnapshot().map
  editor.press([-15, -80], 1, 0)
  editor.paintTo([15, -80])
  editor.undo()
  assert.equal(editor.getSnapshot().map, before)
  editor.paintTo([30, -80])
  assert.equal(editor.getSnapshot().map, before)
})

test('a press without a move places one; a press on a road places nothing and is no undo step', () => {
  const editor = row()
  editor.press([-15, -60], 1, 0)
  editor.endDrag()
  assert.deepEqual(places(editor), [[-15, -60]])
  editor.undo()
  editor.press([0, 0], 1, 0)
  editor.endDrag()
  assert.equal(objects(editor).length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a row stops at the object limit with the message of the brush', () => {
  const far = Array.from({ length: LIMITS.objects - 3 }, (_, i) => ({ id: `${i}`, asset: 'Tree_Pine', x: 1000, z: 1000, turn: 0, scale: 1, seed: 0 }))
  const editor = row({ objects: far })
  pull(editor, [-15, -60], [15, -60])
  assert.equal(objects(editor).length, LIMITS.objects)
  assert.equal(editor.getSnapshot().notice, `No more than ${LIMITS.objects} objects`)
})

test('a row ends at the limit of the map', () => {
  const editor = row({}, 50)
  const edge = LIMITS.coordinate
  pull(editor, [edge - 100, -60], [edge + 1000, -60])
  assert.deepEqual(places(editor), [[edge - 100, -60], [edge - 50, -60], [edge, -60]])
})

test('the distance of a row is from 1 to 50 m; another value keeps the last one with a notice', () => {
  const editor = row({}, 7)
  assert.deepEqual(ROW_GAP, { min: 1, max: 50 })
  for (const bad of [0, 0.5, 51, -3, Number.NaN]) {
    editor.setRowGap(bad)
    assert.equal(editor.getSnapshot().rowGap, 7)
    assert.equal(editor.getSnapshot().notice, 'The distance must be from 1 to 50 m')
  }
  editor.setRowGap(1)
  assert.deepEqual([editor.getSnapshot().rowGap, editor.getSnapshot().notice], [1, ''])
})

test('a stroke at 200 km puts its objects there', () => {
  const editor = start()
  editor.press([200000, 0], 1, 0)
  editor.endDrag()
  assert.ok(objects(editor).length > 0)
  assert.ok(objects(editor).every(({ x, z }) => Math.hypot(x - 200000, z) <= 25))
})
