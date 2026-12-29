import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSETS } from '../src/assets.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap, hitTest } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import { GROUPS, SEEDS, findItem, gateSnap, newObject, shapesOf } from '../src/items.ts'
import { LIMITS, readMap } from '../src/map-file.ts'
import type { MapObject, Road } from '../src/map-file.ts'

let time = 0
const click = (editor: Editor, at: Point) => editor.press(at, 1, (time += 1000))
const map = (editor: Editor) => editor.getSnapshot().map
const errors = (editor: Editor) => readMap(map(editor)).problems.filter(({ level }) => level === 'error')
const steps = (editor: Editor) => {
  let count = 0
  for (; editor.getSnapshot().canUndo; count++) editor.undo()
  for (let i = 0; i < count; i++) editor.redo()
  return count
}
const withRoad = () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [-60, -30])
  click(editor, [60, -30])
  editor.finish()
  return editor
}

test('objects: exact names, scale, turn and seed in range', () => {
  for (const { kinds } of GROUPS) {
    for (const kind of kinds) {
      for (const random of [() => 0, () => 0.5, () => 0.9999999]) {
        const item = newObject(kind, [0, 0], random)
        const asset = ASSETS.get(item.asset)
        assert.ok(asset, item.asset)
        assert.ok(item.scale >= asset.minScale && item.scale <= asset.maxScale)
        assert.ok(Number.isInteger(item.seed) && item.seed >= 0 && item.seed < SEEDS)
        assert.ok(item.turn >= 0 && item.turn < 2 * Math.PI)
      }
    }
  }
  assert.equal(GROUPS.flatMap(({ kinds }) => kinds).reduce((sum, kind) => sum + (shapesOf(kind).length || 1), 0), ASSETS.size)
  assert.equal(newObject('Rock_Red', [0, 0], () => 0.5).asset, 'Rock_Red_B')
})

test('a double or triple click places one object; the limit holds', () => {
  const editor = createEditor()
  editor.setTool('object')
  click(editor, [30, 30])
  editor.press([30, 30], 1, time + 100)
  editor.press([30, 30], 1, time + 200)
  assert.equal(map(editor).objects.length, 1)
  click(editor, [2 * LIMITS.coordinate, 0])
  assert.equal(map(editor).objects[1].x, LIMITS.coordinate)

  const full = createEditor({ ...emptyMap(), objects: Array(LIMITS.objects).fill(map(editor).objects[0]) })
  full.setTool('object')
  click(full, [100, 100])
  assert.equal(map(full).objects.length, LIMITS.objects)
  assert.notEqual(full.getSnapshot().notice, '')
})

test('holes: only fully on a road, turned along it, and a drag cannot leave it', () => {
  const editor = withRoad()
  editor.setTool('hole')
  click(editor, [0, 40])
  click(editor, [0, -24.8])
  assert.equal(map(editor).holes.length, 0)
  assert.notEqual(editor.getSnapshot().notice, '')
  click(editor, [0, -30])
  assert.equal(map(editor).holes[0].turn, 0)
  assert.deepEqual(errors(editor), [])
  editor.setTool('select')
  assert.equal(click(editor, [0, -30]), 'item')
  editor.dragTo([10, -30])
  editor.dragTo([10, 40])
  editor.endDrag()
  assert.equal(map(editor).holes[0].x, 10)
  assert.equal(steps(editor), 3)
  editor.setItem({ asset: 'Road_Pothole_Giant', turn: 0 })
  assert.deepEqual(errors(editor), [])
  // The hole stays when its road goes
  click(editor, [40, -30])
  editor.remove()
  assert.equal(map(editor).holes.length, 1)
})

test('gates: one, then two, never three; snap to a road end', () => {
  const editor = withRoad()
  editor.setTool('gate')
  click(editor, [-58, -29])
  assert.deepEqual({ ...map(editor).gates[0], id: 'g' }, { id: 'g', x: -60, z: -30, turn: 0, height: 0, width: 10.6 })
  click(editor, [100, 100])
  click(editor, [200, 200])
  assert.equal(map(editor).gates.length, 2)
  assert.notEqual(editor.getSnapshot().notice, '')
  assert.deepEqual(errors(editor), [])
  const down: Road[] = [{ id: 'r', surface: 'dirt', width: 4, points: [[0, 0], [0, 40]] }]
  assert.equal(gateSnap(down, [1, 41], 1)?.turn, Math.PI / 2)
  assert.equal(gateSnap(down, [1, 41], 1, 1)?.turn, -Math.PI / 2)
  assert.equal(gateSnap(down, [20, 20], 1), undefined)
})

test('hit order: selected road points, objects, holes, gates, other points, surfaces', () => {
  const editor = withRoad()
  const road = map(editor).roads[0]
  const at: Point = [-60, -30]
  const object: MapObject = { id: 'o', asset: 'Tree_Pine', x: -60, z: -30, turn: 0, scale: 1, seed: 0 }
  const full = { ...map(editor), objects: [object], holes: [{ id: 'h', asset: 'Road_Pothole', x: -60, z: -30, turn: 0 }], gates: [{ id: 'g', x: -60, z: -30, turn: 0, height: 0, width: 10 }] }
  assert.deepEqual(hitTest(full, { road: road.id }, at, 1), { road: road.id, point: 0 })
  assert.deepEqual(hitTest(full, undefined, at, 1), { item: 'o' })
  assert.deepEqual(hitTest({ ...full, objects: [] }, undefined, at, 1), { item: 'h' })
  assert.deepEqual(hitTest({ ...full, objects: [], holes: [] }, undefined, at, 1), { item: 'g' })
  assert.deepEqual(hitTest(map(editor), undefined, at, 1), { road: road.id, point: 0 })
  // A small thing has a minimum hit size
  assert.deepEqual(hitTest(full, undefined, [-52, -30], 9), { item: 'o' })
})

test('one drag and one typed value are one step each; bad values are refused', () => {
  const editor = createEditor()
  editor.setTool('object')
  click(editor, [30, 30])
  editor.setTool('select')
  click(editor, [30, 30])
  for (const x of [31, 32, 33]) editor.dragTo([x, 30])
  editor.endDrag()
  assert.equal(steps(editor), 2)
  click(editor, [33, 30])
  editor.setItem({ turn: 1 })
  editor.setItem({ turn: 1 })
  editor.setItem({ scale: 99 })
  editor.setItem({ asset: 'Nothing' })
  assert.equal(steps(editor), 3)
  click(editor, [33, 30])
  const seed = map(editor).objects[0].seed
  editor.newLook()
  assert.notEqual(map(editor).objects[0].seed, seed)
  editor.remove()
  assert.equal(map(editor).objects.length, 0)
  editor.undo()
  assert.equal(map(editor).objects.length, 1)
})

/** Two gates on one straight road from west to east, placed at its west end and then its east end. */
const gated = (from: number) => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [from, -30])
  click(editor, [-from, -30])
  editor.finish()
  editor.setTool('gate')
  click(editor, [-60, -30])
  click(editor, [60, -30])
  return editor
}
// East is turn 0, so both gates of a west to east ride look east
const east = (editor: Editor) => map(editor).gates.map(({ turn }) => Math.round(Math.cos(turn)))

test('gates: the ride goes in at the first and out at the second, for both drawing orders, placed and dragged', () => {
  for (const from of [-60, 60]) {
    const editor = gated(from)
    assert.deepEqual(east(editor), [1, 1])
    assert.deepEqual(errors(editor), [])
    editor.setTool('select')
    for (const [x, i] of [[-60, 0], [60, 1]]) {
      editor.select(map(editor).gates[i].id)
      editor.dragTo([x, 20])
      editor.dragTo([x + 1, -29])
      editor.endDrag()
    }
    assert.deepEqual(east(editor), [1, 1])
    // The first gate at the east end rides west, into the road
    editor.select(map(editor).gates[0].id)
    editor.dragTo([60, -30])
    editor.endDrag()
    assert.equal(east(editor)[0], -1)
  }
})

test('gates: deleting the first turns the second around in one step', () => {
  const editor = gated(-60)
  const before = map(editor).gates
  editor.select(before[0].id)
  editor.remove()
  assert.deepEqual(map(editor).gates, [{ ...before[1], turn: Math.PI }])
  editor.undo()
  assert.deepEqual(map(editor).gates, before)
  // Deleting the second leaves the first as it is
  editor.select(before[1].id)
  editor.remove()
  assert.deepEqual(map(editor).gates, [before[0]])
  editor.swapGates()
  assert.deepEqual(map(editor).gates, [before[0]])
})

test('gates: swap reverses and turns both, one undo step, twice gives the start', () => {
  const editor = gated(-60)
  const before = map(editor).gates
  editor.swapGates()
  assert.deepEqual(map(editor).gates, [{ ...before[1], turn: Math.PI }, { ...before[0], turn: Math.PI }])
  assert.deepEqual(errors(editor), [])
  editor.undo()
  assert.deepEqual(map(editor).gates, before)
  editor.redo()
  editor.swapGates()
  assert.deepEqual(map(editor).gates, before)
})

test('a gate that snaps takes the width of that road, not of the road under the click', () => {
  const dirt: Road = { id: 'd', surface: 'dirt', width: 4, points: [[-60, -30], [0, -30]] }
  const wide: Road = { id: 'w', surface: 'asphalt', width: 12, points: [[3, -60], [3, 0]] }
  for (const roads of [[dirt], [dirt, wide]]) {
    const editor = createEditor({ ...emptyMap(), roads })
    editor.setTool('gate')
    click(editor, [3, -30])
    assert.deepEqual([map(editor).gates[0].x, map(editor).gates[0].width], [0, 4])
  }
})

test('an object with a large seed from a file can still be changed', () => {
  const editor = createEditor({ ...emptyMap(), objects: [{ id: 'o', asset: 'Rock_Single_A', x: 40, z: -40, turn: 0, scale: 1, seed: 100 }] })
  editor.select('o')
  editor.setItem({ turn: 1 })
  assert.equal(map(editor).objects[0].turn, 1)
  editor.setItem({ seed: SEEDS })
  assert.equal(map(editor).objects[0].seed, 100)
})

// -- The garage --

test('a click in the house or the door zone of a turned garage finds it; next to it does not', () => {
  // Turned by a quarter: the house is at x 91.7 to 108, the door zone at x 86.5 to 91.7, z 43 to 57
  const home = { ...emptyMap(), garage: { id: 'h', x: 100, z: 50, turn: Math.PI / 2 } }
  const inside: Point[] = [[105, 55], [100, 50], [88, 45], [87, 56.9]]
  for (const at of inside) assert.deepEqual(hitTest(home, undefined, at, 0.5), { item: 'h' }, at.join())
  // Beside the house, past its back, past the door zone on the drive, and where an unturned house would be
  const outside: Point[] = [[100, 60], [110, 50], [84, 50], [100, 42]]
  for (const at of outside) assert.equal(hitTest(home, undefined, at, 0.5), undefined, at.join())
  assert.deepEqual(findItem(home, 'h'), { kind: 'garage', index: 0, value: home.garage })
  assert.equal(findItem(emptyMap(), 'h'), undefined)
})
