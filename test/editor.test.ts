import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_STEPS, createEditor, emptyMap, hitTest } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import type { Point } from '../src/curve.ts'
import { exportMap, openFile } from '../src/files.ts'
import { LIMITS, readMap } from '../src/map-file.ts'

let time = 0
/** A slow click, never part of a double click. */
const click = (editor: Editor, at: Point) => editor.press(at, 1, (time += 1000))
const double = (editor: Editor, at: Point) => {
  click(editor, at)
  editor.press(at, 1, time + 100)
}
const roads = (editor: Editor) => editor.getSnapshot().map.roads
const drawRoad = (editor: Editor, points: Point[]) => {
  editor.setTool('asphalt')
  for (const point of points) click(editor, point)
  editor.finish()
  editor.setTool('select')
}
const line: Point[] = [[-60, -30], [0, -30], [60, -30]]
const withRoad = () => {
  const editor = createEditor()
  drawRoad(editor, line)
  return editor
}

test('an empty map has no gates and a random id', () => {
  assert.deepEqual(emptyMap().gates, [])
  assert.notEqual(emptyMap().id, emptyMap().id)
})

test('a drawn road is one step, valid, with the default width', () => {
  const editor = withRoad()
  assert.equal(roads(editor)[0].width, 10.6)
  assert.ok(readMap(editor.getSnapshot().map).problems.every(({ level }) => level !== 'error'))
  editor.undo()
  assert.equal(roads(editor).length, 0)
  assert.equal(editor.getSnapshot().selection, undefined)
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.redo()
  assert.deepEqual(roads(editor)[0].points, line)
})

test('double click ends the road without two equal points; one point is not kept', () => {
  const editor = createEditor()
  editor.setTool('dirt')
  click(editor, [0, 0])
  double(editor, [20, 0])
  assert.deepEqual(roads(editor)[0].points, [[0, 0], [20, 0]])
  double(editor, [50, 50])
  assert.equal(roads(editor).length, 1)
  assert.equal(editor.getSnapshot().draft.length, 0)
})

test('a sand and a wet road are 4 m wide; a selected road changes its type; one step each', () => {
  for (const surface of ['sand', 'wet'] as const) {
    const editor = createEditor()
    editor.setTool(surface)
    click(editor, [0, 0])
    double(editor, [20, 0])
    assert.deepEqual([roads(editor)[0].surface, roads(editor)[0].width], [surface, 4])
    editor.undo()
    assert.equal(roads(editor).length, 0)
    editor.redo()
    editor.setTool('select')
    click(editor, [0, 0])
    editor.setRoad({ surface: 'asphalt' })
    assert.equal(roads(editor)[0].surface, 'asphalt')
    editor.undo()
    assert.equal(roads(editor)[0].surface, surface)
  }
})

test('escape and backspace while drawing', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [0, 0])
  click(editor, [20, 0])
  editor.remove()
  assert.equal(editor.getSnapshot().draft.length, 1)
  editor.escape()
  assert.equal(editor.getSnapshot().draft.length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('one drag is one step, keeps unchanged roads, and a new change clears redo', () => {
  const editor = withRoad()
  drawRoad(editor, [[0, 50], [20, 50]])
  const [first, second] = roads(editor)
  assert.equal(click(editor, [0, -30]), 'point')
  for (const x of [1, 2, 3]) editor.dragTo([x, -40])
  editor.endDrag()
  assert.deepEqual(roads(editor)[0].points[1], [3, -40])
  assert.equal(roads(editor)[1], second)
  editor.undo()
  assert.equal(roads(editor)[0], first)
  assert.equal(editor.getSnapshot().canRedo, true)
  editor.setRoad({ width: 7 })
  click(editor, [0, -30])
  editor.setRoad({ width: 7 })
  assert.equal(editor.getSnapshot().canRedo, false)
})

test('a drag back to the start is no step; points stay inside the limit', () => {
  const editor = withRoad()
  click(editor, [0, -30])
  editor.dragTo([5, 5])
  editor.dragTo([0, -30])
  editor.endDrag()
  editor.undo()
  assert.equal(roads(editor).length, 0)
  editor.redo()
  click(editor, [0, -30])
  editor.dragTo([9999, -9999])
  editor.endDrag()
  assert.deepEqual(roads(editor)[0].points[1], [LIMITS.coordinate, -LIMITS.coordinate])
})

test('hit test: points first, then the surface', () => {
  const editor = withRoad()
  const { map } = editor.getSnapshot()
  const id = map.roads[0].id
  assert.deepEqual(hitTest(map, undefined, [0.5, -30], 1), { road: id, point: 1 })
  assert.deepEqual(hitTest(map, undefined, [30, -25], 1), { road: id })
  assert.equal(hitTest(map, undefined, [30, -20], 1), undefined)
  // Zoomed far out the hit size is bigger than the road
  assert.deepEqual(hitTest(map, undefined, [30, -10], 25), { road: id })
})

test('double click on the selected road adds a point; delete removes a point, then the road', () => {
  const editor = withRoad()
  double(editor, [30, -30])
  assert.equal(roads(editor)[0].points.length, 4)
  assert.equal(editor.getSnapshot().selection?.point, 2)
  editor.undo()
  assert.equal(editor.getSnapshot().selection?.point, undefined)
  click(editor, [0, -30])
  editor.remove()
  assert.deepEqual(roads(editor)[0].points, [line[0], line[2]])
  click(editor, line[0])
  editor.remove()
  assert.equal(roads(editor).length, 0)
  editor.undo()
  click(editor, [30, -30])
  editor.remove()
  assert.equal(roads(editor).length, 0)
  assert.equal(editor.getSnapshot().selection, undefined)
})

test('width limits, history limit, road and point limits', () => {
  const editor = withRoad()
  for (const width of [0, -1, NaN, LIMITS.width + 1]) editor.setRoad({ width })
  assert.equal(roads(editor)[0].width, 10.6)
  for (let i = 0; i < MAX_STEPS + 20; i++) editor.setRoad({ width: 1 + (i % 2) })
  let steps = 0
  for (; editor.getSnapshot().canUndo; steps++) editor.undo()
  assert.equal(steps, MAX_STEPS)

  const full = createEditor()
  for (let i = 0; i < LIMITS.roads; i++) drawRoad(full, [[0, i * 3], [10, i * 3]])
  full.setTool('asphalt')
  click(full, [500, 500])
  assert.equal(full.getSnapshot().draft.length, 0)
  assert.notEqual(full.getSnapshot().notice, '')
  assert.equal(new Set(roads(full).map(({ id }) => id)).size, LIMITS.roads)

  const long = createEditor()
  long.setTool('asphalt')
  for (let i = 0; i < LIMITS.roadPoints + 5; i++) click(long, [(i % 50) * 3, Math.floor(i / 50) * 3])
  assert.equal(long.getSnapshot().draft.length, LIMITS.roadPoints)
})

test('a refused road width gives a message; a good change clears it', () => {
  const editor = withRoad()
  editor.setRoad({ width: LIMITS.width + 1 })
  assert.match(editor.getSnapshot().notice, /Width must be/)
  editor.setRoad({ width: 7 })
  assert.equal(editor.getSnapshot().notice, '')
})

test('over and under other roads move the selected asphalt road in the list, one step each', () => {
  const editor = withRoad()
  drawRoad(editor, [[0, 50], [20, 50]])
  drawRoad(editor, [[0, 80], [20, 80]])
  const start = roads(editor)
  const [first, second, third] = start
  click(editor, [0, 50])
  const selection = { road: second.id, point: 0 }

  editor.moveRoad('over')
  assert.deepEqual(roads(editor), [first, third, second])
  assert.deepEqual(editor.getSnapshot().selection, selection)
  const moved = editor.getSnapshot()
  editor.moveRoad('over')
  assert.equal(editor.getSnapshot(), moved)
  editor.undo()
  assert.deepEqual(roads(editor), start)
  assert.deepEqual(editor.getSnapshot().selection, selection)

  editor.moveRoad('under')
  assert.deepEqual(roads(editor), [second, first, third])
  assert.deepEqual(editor.getSnapshot().selection, selection)
  const bottom = editor.getSnapshot()
  editor.moveRoad('under')
  assert.equal(editor.getSnapshot(), bottom)
  editor.undo()
  assert.deepEqual(roads(editor), start)

  // A dirt road never goes up; without a selected road nothing moves
  editor.setRoad({ surface: 'dirt' })
  const dirt = editor.getSnapshot()
  editor.moveRoad('over')
  editor.moveRoad('under')
  assert.equal(editor.getSnapshot(), dirt)
  editor.escape()
  const none = editor.getSnapshot()
  editor.moveRoad('over')
  assert.equal(editor.getSnapshot(), none)
})

// -- Road heights --

/** The road with its middle point selected. */
const picked = () => {
  const editor = withRoad()
  click(editor, [0, -30])
  return editor
}
const points = (editor: Editor) => roads(editor)[0].points

test('a typed height is one undo step, the same value none, and a wrong one is refused', () => {
  const editor = picked()
  editor.setHeight(5)
  assert.deepEqual(points(editor), [[-60, -30], [0, -30, 5], [60, -30]])
  const map = editor.getSnapshot().map
  editor.setHeight(5)
  assert.equal(editor.getSnapshot().map, map)
  for (const wrong of [-1, 100.5, NaN, Infinity]) {
    editor.setHeight(wrong)
    assert.equal(editor.getSnapshot().map, map)
    assert.equal(editor.getSnapshot().notice, 'Height must be from 0 to 100')
  }
  editor.setHeight(100)
  assert.equal(editor.getSnapshot().notice, '')
  editor.undo()
  assert.deepEqual(points(editor), [[-60, -30], [0, -30, 5], [60, -30]])
  editor.undo()
  assert.deepEqual(points(editor), line)
  editor.redo()
  assert.deepEqual(points(editor), [[-60, -30], [0, -30, 5], [60, -30]])
  click(editor, [0, -30])
  editor.setHeight(0)
  assert.deepEqual(points(editor), line)
})

test('a height needs a selected point', () => {
  const editor = withRoad()
  const map = editor.getSnapshot().map
  editor.setHeight(5)
  assert.equal(editor.getSnapshot().map, map)
})

test('a moved point keeps its height', () => {
  const editor = picked()
  editor.setHeight(5)
  editor.dragTo([0, -20])
  editor.dragTo([4, -10])
  editor.endDrag()
  assert.deepEqual(points(editor)[1], [4, -10, 5])
  editor.undo()
  assert.deepEqual(points(editor)[1], [0, -30, 5])
})

test('a new point gets the height of the curve there, so the road keeps its shape', () => {
  const rounded = (values: (number | undefined)[]) => values.map((value = 0) => Math.round(value * 100) / 100)
  const editor = picked()
  editor.setHeight(6)
  double(editor, [-30, -30])
  assert.deepEqual(points(editor).map(rounded), [[-60, -30], [-30, -30, 3], [0, -30, 6], [60, -30]])
  double(editor, [45, -30])
  // Down from 6 to 0 over 60 m, flat at both ends
  const [x, , height] = points(editor)[3]
  const t = x / 60
  assert.ok(Math.abs(x - 45) < 0.5)
  assert.equal(height, Math.round(6 * (1 - t * t * (3 - 2 * t)) * 100) / 100)
  const flat = withRoad()
  double(flat, [-30, -30])
  assert.deepEqual(points(flat).map(rounded)[1], [-30, -30])
})

test('heights stay after a neighbour is deleted, and after save and open', async () => {
  const editor = picked()
  editor.setHeight(6)
  click(editor, [60, -30])
  editor.setHeight(2)
  click(editor, [-60, -30])
  editor.remove()
  assert.deepEqual(points(editor), [[0, -30, 6], [60, -30, 2]])
  editor.undo()
  assert.deepEqual(points(editor), [[-60, -30], [0, -30, 6], [60, -30, 2]])
  editor.redo()
  const { text } = exportMap(editor.getSnapshot().map, [])
  assert.ok(text)
  const next = createEditor()
  await openFile(next, { size: text.length, text: async () => text })
  assert.deepEqual(points(next), [[0, -30, 6], [60, -30, 2]])
})
