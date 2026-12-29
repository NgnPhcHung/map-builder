import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_STEPS, WIDTHS, createEditor, emptyMap, hitTest, mapWithDraft } from '../src/editor.ts'
import type { Editor, Selection, Tool } from '../src/editor.ts'
import type { Point, RoadPoint } from '../src/curve.ts'
import { bridgesOf } from '../src/bridges.ts'
import { exportMap, openFile } from '../src/files.ts'
import { FLAT, groundOf } from '../src/ground.ts'
import { heightOf } from '../src/heights.ts'
import type { LandBrush } from '../src/land.ts'
import { GROUPS, familyOf, turnOfRoad } from '../src/items.ts'
import { LIMITS, readMap } from '../src/map-file.ts'
import type { MapFile, Road } from '../src/map-file.ts'
import { lengthOf, roadOfHole } from '../src/road-shape.ts'
import { landOf } from '../src/scene-land.ts'
import { areaOf } from '../src/walls.ts'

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

test('a road to 195 km makes the board grow, and undo makes it small again', () => {
  const editor = createEditor()
  const start = landOf(editor.getSnapshot().map)
  drawRoad(editor, [[0, 0], [195_000, 0]])
  assert.equal(landOf(editor.getSnapshot().map).maxX, 400_000)
  editor.undo()
  assert.deepEqual(landOf(editor.getSnapshot().map), start)
  assert.equal(start.maxX, 200_000)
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
  const edge = LIMITS.coordinate
  const far = createEditor()
  drawRoad(far, [[edge - 100, 100 - edge], [edge - 40, 100 - edge]])
  click(far, [edge - 40, 100 - edge])
  far.dragTo([2 * edge, -2 * edge])
  far.endDrag()
  assert.deepEqual(roads(far)[0].points[1], [edge, -edge])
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

const thing = (id: string, asset: string, x: number, z: number, scale = 1) => ({ id, asset, x, z, turn: 0, scale, seed: 0 })
/** A map with these things and nothing else. */
const withThings = (...objects: ReturnType<typeof thing>[]) => ({ ...emptyMap(), objects })

test('a tree on a road: a click at its foot means the tree, not over a road point; beside the foot it is the road', () => {
  const { map } = withRoad().getSnapshot()
  const road = map.roads[0].id
  const full = { ...map, objects: [thing('pine', 'Tree_Pine', 0, -28, 1.2)] }
  assert.deepEqual(hitTest(full, undefined, [0, -28], 0.5), { item: 'pine' })
  assert.deepEqual(hitTest(full, { road }, [0, -30], 0.5), { road, point: 1 })
  assert.deepEqual(hitTest(full, undefined, [0, -30], 0.5), { road, point: 1 })
  // 3 m beside the pine, and 10 m
  assert.deepEqual(hitTest(full, undefined, [3, -28], 0.5), { road })
  assert.deepEqual(hitTest(full, undefined, [10, -30], 0.5), { road })
  assert.deepEqual(hitTest(full, undefined, [0, -34], 0.5), { road })
})

test('what the map says it sees decides the click, not only the place', () => {
  const editor = createEditor(withThings(thing('pine', 'Tree_Pine', 0, 0, 1.2)))
  assert.equal(editor.press([0, 0], 0.5, (time += 1000), false, null), 'empty')
  assert.equal(editor.getSnapshot().selection, undefined)
  // The crown is seen 2 m from the foot
  assert.equal(editor.press([2, 0], 0.5, (time += 1000), false, { item: 'pine' }), 'item')
  assert.deepEqual(editor.getSnapshot().selection, { item: 'pine' })
})

test('an old map with faults opens and takes a click, and a map is saved as the same text', async () => {
  const file = (text: string) => ({ size: text.length, text: async () => text })
  const faulty = withThings(thing('new', 'Tree_Mango', -40, 0), thing('same', 'Tree_Pine', -20, 0, 1e9), thing('same', 'Rock_Single_A', -60, 0))
  const editor = createEditor()
  await openFile(editor, file(JSON.stringify(faulty)))
  const { map } = editor.getSnapshot()
  const opened = JSON.stringify(map)
  const spots: Point[] = [[-40, 0], [-20, 0], [-60, 0], [500, 500]]
  for (const at of spots) {
    hitTest(map, undefined, at, 0.5)
  }
  assert.equal(JSON.stringify(editor.getSnapshot().map), opened)
  // Opening gives the second of two equal ids a new one, as before
  assert.deepEqual({ ...map, objects: map.objects.with(2, { ...map.objects[2], id: 'same' }) }, faulty)

  const { text = '' } = exportMap(withThings(thing('pine', 'Tree_Pine', -40, 0, 1.2)), [])
  await openFile(editor, file(text))
  click(editor, [-40, 0])
  assert.deepEqual(editor.getSnapshot().selection, { item: 'pine' })
  assert.equal(exportMap(editor.getSnapshot().map, []).text, text)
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

// -- What the map showed --

const rock = (id: string, x: number, z: number) => ({ id, asset: 'Rock_Single_A', x, z, turn: 0, scale: 1, seed: 0 })
/** A road 'a' with a middle point 2 m high, and the given objects. */
const climbing = (objects = [rock('o', 0, 0)]) => createEditor({ ...emptyMap(), roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points: [[-60, -30], [0, -30, 2], [60, -30]] }], objects })

test('press takes what was seen, not what is at the place', () => {
  const editor = createEditor({ ...emptyMap(), objects: [rock('o', 0, 0), rock('t', 20, 0)] })
  assert.equal(editor.press([0, 0], 1, 0, false, { item: 't' }), 'item')
  assert.deepEqual(editor.getSnapshot().selection, { item: 't' })
})

test('null says that nothing was seen there, so a road above the place is not taken', () => {
  const editor = createEditor({ ...emptyMap(), roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points: [[-60, -30, 10], [0, -30, 10], [60, -30, 10]] }] })
  editor.press([0, -30], 1, 1000, false, { road: 'a' })
  const { map } = editor.getSnapshot()
  assert.equal(editor.press([0, -30], 1, 2000, false, null), 'empty')
  assert.equal(editor.getSnapshot().selection, undefined)
  editor.dragTo([5, 5])
  editor.endDrag()
  assert.equal(editor.getSnapshot().map, map)
  // Without `seen` nothing was looked at, so the place on the ground decides
  editor.press([0, -30], 1, 3000, false, { road: 'a' })
  assert.equal(editor.press([0, -30], 1, 4000), 'point')
  assert.deepEqual(editor.getSnapshot().selection, { road: 'a', point: 1 })
})

test('a road point that was seen is dragged at once', () => {
  const editor = climbing()
  assert.equal(editor.press([5, 5], 1, 0, false, { road: 'a', point: 1 }), 'point')
  editor.dragTo([2, -20])
  editor.endDrag()
  assert.deepEqual(points(editor)[1], [2, -20, 2])
})

test('two clicks on a seen road put a point in', () => {
  // The rock is at the place, but the road was seen
  const editor = climbing([rock('o', -30, -30)])
  const press = (at: number) => editor.press([-30, -30], 1, at, false, { road: 'a' })
  press(1000)
  press(2000)
  press(2100)
  assert.equal(points(editor).length, 4)
  assert.ok(Math.abs(points(editor)[1][0] + 30) < 0.5)
})

test('a placing tool does not care what was seen', () => {
  const editor = climbing()
  editor.setTool('asphalt')
  assert.equal(editor.press([0, 0], 1, 1000, false, { item: 'o' }), 'stroke')
  editor.press([20, 0], 1, 2000, false, { road: 'a', point: 1 })
  assert.deepEqual(editor.getSnapshot().draft, [[0, 0], [20, 0]])
  assert.equal(editor.getSnapshot().selection, undefined)
})

test('dragHeight', () => {
  const choose = () => {
    const editor = climbing()
    editor.press([0, -30], 1, 0, false, { road: 'a', point: 1 })
    return editor
  }
  const editor = choose()
  editor.dragHeight(3)
  editor.dragHeight(5.04)
  editor.endDrag()
  assert.deepEqual(points(editor)[1], [0, -30, 5])
  editor.undo()
  assert.deepEqual(points(editor)[1], [0, -30, 2])
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.redo()
  assert.deepEqual(points(editor)[1], [0, -30, 5])
  editor.press([0, -30], 1, 1000, false, { road: 'a', point: 1 })
  editor.dragHeight(-4)
  editor.endDrag()
  assert.deepEqual(points(editor)[1], [0, -30])
  editor.dragHeight(140)
  editor.endDrag()
  assert.deepEqual(points(editor)[1], [0, -30, LIMITS.height])

  const back = choose()
  const { map } = back.getSnapshot()
  // No change: the same map, so nothing is built again
  back.dragHeight(2.04)
  assert.equal(back.getSnapshot().map, map)
  back.dragHeight(7)
  back.dragHeight(2)
  back.endDrag()
  assert.equal(back.getSnapshot().canUndo, false)
  assert.equal(back.getSnapshot().map, map)

  for (const selection of [undefined, { road: 'a' }, { item: 'o' }]) {
    const none = climbing()
    if (selection) none.press([0, 0], 1, 0, false, selection)
    const before = none.getSnapshot().map
    none.dragHeight(5)
    none.endDrag()
    assert.equal(none.getSnapshot().map, before)
  }
})

// -- The Hole tool on the map: `seen` is the road at the mouse, or null --

const UNDER = 'A hole must be fully on one road, with no other road above it'
const asphalt = (id: string, width: number, points: RoadPoint[]): Road => ({ id, surface: 'asphalt', width, points })
/** Two flat roads that cross at 0, 0: a bridge lifts 'deck', the later one, over 'lower'. */
const crossing = [asphalt('lower', 10.6, [[-200, 0], [200, 0]]), asphalt('deck', 8, [[0, -200], [0, 200]])]
const holesOn = (roads: Road[], random?: () => number) => {
  const editor = createEditor({ ...emptyMap(), roads }, random)
  const { bridges } = bridgesOf({ roads: roads })
  editor.setTool('hole')
  let time = 0
  const press = (at: Point, seen?: Selection | null) => editor.press(at, 1, (time += 1000), false, seen, bridges)
  const holes = () => editor.getSnapshot().map.holes
  return { editor, press, holes, roadsUnderHoles: () => holes().map((hole) => roadOfHole(hole, roads, bridges, FLAT)?.id) }
}

test('a seen road under another road gets no hole, and no undo step', () => {
  const { editor, press, holes } = holesOn(crossing)
  press([0, 0], { road: 'lower' })
  assert.deepEqual([holes(), editor.getSnapshot().notice, editor.getSnapshot().canUndo], [[], UNDER, false])
})

test('the seen road gets the hole: the deck, and the lower road beside the deck', () => {
  const { press, holes, roadsUnderHoles, editor } = holesOn(crossing)
  press([0, 0], { road: 'deck' })
  press([12, 0], { road: 'lower' })
  assert.deepEqual(roadsUnderHoles(), ['deck', 'lower'])
  assert.deepEqual(holes().map(({ turn }) => turn), [turnOfRoad(crossing[1].points, [0, 0]), 0])
  assert.equal(editor.getSnapshot().notice, '')
})

test('a raised road early in the list gives its own turn to the hole on it', () => {
  const roads = [asphalt('high', 10.6, [[-40, -40, 5], [40, 40, 5]]), asphalt('low', 10.6, [[-60, 0], [60, 0]])]
  const { press, holes, roadsUnderHoles } = holesOn(roads)
  press([0, 0], { road: 'high' })
  assert.deepEqual(roadsUnderHoles(), ['high'])
  assert.equal(holes()[0].turn, turnOfRoad(roads[0].points, [0, 0]))
})

test('no seen road gets no hole, also where a road lies above that place', () => {
  const { editor, press, holes } = holesOn(crossing)
  press([0, 8], null)
  assert.deepEqual([holes(), editor.getSnapshot().notice, editor.getSnapshot().canUndo], [[], UNDER, false])
})

test('without `seen` the road on top takes the hole', () => {
  const { editor, press, roadsUnderHoles } = holesOn(crossing)
  press([0, 0])
  assert.deepEqual(roadsUnderHoles(), ['deck'])
  press([100, 50])
  assert.equal(editor.getSnapshot().notice, 'A hole must be fully on one road')
})

test('random holes go only on the seen road', () => {
  let seed = 1
  const { editor, press, roadsUnderHoles } = holesOn(crossing, () => (seed = (seed * 48271) % 2147483647) / 2147483647)
  editor.setRandom(true)
  press([0, 8], null)
  assert.deepEqual([roadsUnderHoles(), editor.getSnapshot().notice], [[], UNDER])
  // Beside the deck and at its edges: some random places are on the deck
  for (const x of [-6, -3, 0, 3, 6]) press([x, 0], { road: 'lower' })
  assert.ok(roadsUnderHoles().length > 2)
  assert.deepEqual(new Set(roadsUnderHoles()), new Set(['lower']))
})

test('in a junction, the seen road does not count as one above the road it joins', () => {
  // 'side' ends on 'through' and is drawn over it. A hole this near its end is fully on 'through' only
  const roads = [asphalt('through', 10.6, [[-100, 0], [100, 0]]), asphalt('side', 8, [[0, 0], [0, 100]])]
  const { editor, press, holes, roadsUnderHoles } = holesOn(roads)
  press([0, 0.2], { road: 'side' })
  assert.deepEqual([roadsUnderHoles(), holes().map(({ turn }) => turn), editor.getSnapshot().notice], [['through'], [0], ''])
})

test('random holes stay off a road beside the clicked one', () => {
  // 0.5 m of ground between them: the random radius reaches from 'a' to 'b'
  const roads = [asphalt('a', 6, [[-200, 0], [200, 0]]), asphalt('b', 6, [[-200, 6.5], [200, 6.5]])]
  const clicks = (seen?: Selection) => {
    let seed = 1
    const { editor, press, roadsUnderHoles } = holesOn(roads, () => (seed = (seed * 48271) % 2147483647) / 2147483647)
    editor.setRandom(true)
    for (let x = -100; x <= 100; x += 20) press([x, 2], seen)
    return new Set(roadsUnderHoles())
  }
  assert.deepEqual(clicks({ road: 'a' }), new Set(['a']))
  // Nothing says which road is seen
  assert.deepEqual(clicks(), new Set(['a', 'b']))
})

test('where two roads cross at one height, the road on top still gives the turn', () => {
  // A hole turned like 'wide' would stick out of 'dirt' here, one turned like 'dirt' does not
  const roads: Road[] = [asphalt('wide', 10.6, [[-100, 0], [100, 0]]), { id: 'dirt', surface: 'dirt', width: 4, points: [[0, -100], [0, 100]] }]
  const { press, holes, roadsUnderHoles } = holesOn(roads)
  press([1.65, 0], { road: 'dirt' })
  assert.deepEqual([roadsUnderHoles(), holes().map(({ turn }) => turn)], [['dirt'], [turnOfRoad(roads[1].points, [1.65, 0])]])
})

test('another group of the Object tool takes its first kind, so a click places what is shown', () => {
  const editor = createEditor()
  const kind = () => editor.getSnapshot().kind
  const [first, second] = GROUPS.find(({ group }) => group === 'rock')!.kinds
  editor.setTool('object')
  editor.setScatterGroup('rock')
  assert.equal(kind(), first)
  click(editor, [20, 20])
  assert.equal(familyOf(editor.getSnapshot().map.objects[0].asset), first)
  // A kind of the shown group stays
  editor.setKind(second)
  editor.setScatterGroup('rock')
  assert.equal(kind(), second)
  // Also with Random on: one card is marked when it goes off again
  editor.setRandom(true)
  editor.setScatterGroup('bush')
  editor.setRandom(false)
  assert.equal(kind(), GROUPS.find(({ group }) => group === 'bush')!.kinds[0])
})

// -- The thing at the mouse --

const seeded = (seed = 7) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const straight = asphalt('a', 10.6, [[-60, -30], [60, -30]])
const onRoad = (patch: Partial<MapFile> = {}) => createEditor({ ...emptyMap(), roads: [straight], ...patch }, seeded())
/** The thing without its id: each call of `preview` makes a new one. */
const bare = (thing: object | undefined) => ({ ...thing, id: '' })
const listOf = { object: 'objects', hole: 'holes', gate: 'gates', wall: 'walls' } as const

test('preview gives what the next click adds, for each tool that places a thing', () => {
  const editor = onRoad()
  // The gate near the end of the road snaps to it; the last click is outside the map
  const clicks: [keyof typeof listOf, Point][] = [['object', [10, 10]], ['hole', [3, -29]], ['gate', [59.5, -30.5]], ['gate', [0, -30]], ['wall', [20, 20]], ['object', [2 * LIMITS.coordinate, 0]]]
  for (const [tool, at] of clicks) {
    editor.setTool(tool)
    const found = editor.preview(at, 1)
    click(editor, at)
    const placed = editor.getSnapshot().map[listOf[tool]]
    assert.equal(found?.kind, tool)
    assert.equal(found.index, placed.length - 1)
    assert.deepEqual(bare(found.value), bare(placed.at(-1)))
  }
  assert.equal(editor.getSnapshot().map.gates.length, 2)
  assert.equal(editor.getSnapshot().map.objects.length, 2)
})

test('the next object is rolled before the click, and anew after it, for another kind and another tool', () => {
  const editor = createEditor(emptyMap(), seeded())
  const roll = (at: Point) => {
    const found = editor.preview(at, 1)
    assert.ok(found?.kind === 'object')
    const { asset, turn, scale, seed } = found.value
    return { asset, turn, scale, seed }
  }
  editor.setTool('object')
  const first = roll([0, 0])
  assert.deepEqual(roll([5, 5]), first)
  click(editor, [0, 0])
  const second = roll([0, 0])
  assert.notDeepEqual(second, first)
  // The same card again keeps the roll
  editor.setKind(editor.getSnapshot().kind)
  editor.setTool('object')
  assert.deepEqual(roll([0, 0]), second)
  editor.setKind('Tree_Banyan')
  const banyan = roll([0, 0])
  assert.match(banyan.asset, /^Tree_Banyan/)
  assert.notEqual(banyan.turn, second.turn)
  editor.setTool('wall')
  editor.setTool('object')
  assert.notEqual(roll([0, 0]).turn, banyan.turn)
  editor.setScatterGroup('rock')
  assert.equal(familyOf(roll([0, 0]).asset), editor.getSnapshot().kind)
})

test('preview takes the road seen on the map and the bridges, as press does', () => {
  const { editor, press, holes } = holesOn(crossing)
  const { bridges } = bridgesOf({ roads: crossing })
  assert.equal(editor.preview([0, 0], 1, { road: 'lower' }, bridges), undefined)
  assert.equal(editor.preview([0, 8], 1, null, bridges), undefined)
  for (const [at, road] of [[[0, 0], 'deck'], [[12, 0], 'lower']] satisfies [Point, string][]) {
    const found = editor.preview(at, 1, { road }, bridges)
    press(at, { road })
    assert.deepEqual(bare(found?.value), bare(holes().at(-1)))
  }
  assert.equal(holes().length, 2)
})

test('with Random on the gate still has its preview, as Random does not change a gate', () => {
  const editor = onRoad()
  editor.setRandom(true)
  editor.setTool('gate')
  const found = editor.preview([0, -30], 1)
  click(editor, [0, -30])
  assert.equal(found?.kind, 'gate')
  assert.deepEqual(bare(found.value), bare(editor.getSnapshot().map.gates.at(-1)))
  for (const tool of ['object', 'hole', 'wall'] as const) {
    editor.setTool(tool)
    assert.equal(editor.preview([0, -30], 1), undefined, tool)
  }
})

test('no preview when the click would add nothing', () => {
  const editor = onRoad()
  assert.equal(editor.preview([0, -30], 1), undefined)
  for (const tool of ['asphalt', 'dirt', 'brush', 'grass', 'scale', 'picture'] as const) {
    editor.setTool(tool)
    assert.equal(editor.preview([0, -30], 1), undefined, tool)
  }
  editor.setTool('hole')
  assert.equal(editor.preview([0, 50], 1), undefined)
  editor.setTool('gate')
  click(editor, [-59, -30])
  click(editor, [59, -30])
  assert.equal(editor.preview([0, -30], 1), undefined)

  for (const tool of ['object', 'hole', 'wall'] as const) {
    const random = onRoad()
    random.setTool(tool)
    assert.ok(random.preview([0, -30], 1))
    random.setRandom(true)
    assert.equal(random.preview([0, -30], 1), undefined, tool)
  }

  const rocks = Array.from({ length: LIMITS.objects }, (_, i) => rock(`o${i}`, 0, 0))
  const walls = Array.from({ length: LIMITS.walls }, (_, i) => ({ id: `w${i}`, asset: 'Wall_Stone', x: 0, z: 0, turn: 0, pieces: [] }))
  const holes = Array.from({ length: LIMITS.holes }, (_, i) => ({ id: `h${i}`, asset: 'Road_Pothole', x: 0, z: -30, turn: 0 }))
  const long = { id: 'long', asset: 'Wall_Stone', x: 0, z: 0, turn: 0, pieces: Array<string>(LIMITS.allPieces).fill('Straight_A') }
  const fullMaps: [Tool, Partial<MapFile>][] = [['object', { objects: rocks }], ['wall', { walls }], ['wall', { walls: [long] }], ['hole', { holes }]]
  for (const [tool, patch] of fullMaps) {
    const full = onRoad(patch)
    full.setTool(tool)
    assert.equal(full.preview([0, -30], 1), undefined, tool)
  }
})

test('preview changes neither the map, the notice, the selection nor the undo steps', () => {
  const editor = onRoad()
  editor.setTool('wall')
  click(editor, [20, 20])
  editor.setTool('hole')
  click(editor, [0, 50])
  assert.notEqual(editor.getSnapshot().notice, '')
  const before = editor.getSnapshot()
  let told = 0
  editor.subscribe(() => told++)
  editor.preview([0, -30], 1)
  editor.preview([0, 50], 1)
  assert.equal(editor.getSnapshot(), before)
  assert.equal(told, 0)
  editor.undo()
  assert.equal(editor.getSnapshot().map.walls.length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('Escape puts the card down: Select; a road being drawn is dropped first', () => {
  const editor = onRoad()
  for (const tool of ['asphalt', 'dirt', 'sand', 'wet', 'object', 'brush', 'grass', 'hole', 'gate', 'wall'] as const) {
    editor.setTool(tool)
    editor.escape()
    assert.equal(editor.getSnapshot().tool, 'select', tool)
  }
  editor.setTool('asphalt')
  click(editor, [0, 0])
  editor.escape()
  assert.deepEqual([editor.getSnapshot().tool, editor.getSnapshot().draft], ['asphalt', []])
  // The wall that was just placed stays selected for the panel, until the next Escape
  editor.setTool('wall')
  click(editor, [20, 20])
  editor.escape()
  assert.equal(editor.getSnapshot().tool, 'select')
  assert.ok(editor.getSnapshot().selection)
  editor.escape()
  assert.equal(editor.getSnapshot().selection, undefined)
  // For these Escape starts again, as their hint says
  for (const tool of ['scale', 'picture'] as const) {
    editor.setTool(tool)
    editor.escape()
    assert.equal(editor.getSnapshot().tool, tool)
  }
})

// -- The bar of the selected thing: turn --

const wallAt = (id: string, x: number, z: number) => ({ id, asset: 'Wall_Stone', x, z, turn: 0, pieces: ['Straight'] })
const gateAt = (id: string, x: number) => ({ id, x, z: -30, turn: 0, height: 0, width: 10.6 })
const holeAt = (id: string, x: number, z: number, turn = 0, asset = 'Road_Pothole') => ({ id, asset, x, z, turn })
const oneOfEach = () => ({ ...emptyMap(), roads: [straight], objects: [thing('o', 'Tree_Pine', 0, 0)], holes: [holeAt('h', 0, -30)], gates: [gateAt('g', 40)], walls: [wallAt('w', 20, 20)] })

test('dragTurn: many turns of one drag are one undo step, for each kind of thing', () => {
  for (const id of ['o', 'h', 'g', 'w']) {
    const start = oneOfEach()
    const editor = createEditor(start)
    editor.select(id)
    for (const turn of [0.1, 0.2, 0.3, 0.2, 0.15]) editor.dragTurn(turn)
    editor.endDrag()
    const { map } = editor.getSnapshot()
    assert.equal([...map.objects, ...map.holes, ...map.gates, ...map.walls].find((item) => item.id === id)?.turn, 0.15, id)
    assert.deepEqual(editor.getSnapshot().selection, { item: id })
    editor.undo()
    assert.equal(editor.getSnapshot().map, start, id)
    assert.equal(editor.getSnapshot().canUndo, false, id)
  }
})

test('dragTurn: back to the first turn is no step', () => {
  const start = oneOfEach()
  const editor = createEditor(start)
  editor.select('o')
  editor.dragTurn(1)
  editor.dragTurn(0)
  editor.endDrag()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('dragTurn: a hole that would leave the road keeps its last good turn, and the notice says why', () => {
  const road = asphalt('a', 2, [[-60, -30], [60, -30]])
  const editor = createEditor({ ...emptyMap(), roads: [road], holes: [holeAt('h', 0, -30, 0, 'Road_Pothole_Giant')] })
  editor.select('h')
  editor.dragTurn(0.1)
  editor.dragTurn(Math.PI / 2)
  assert.equal(editor.getSnapshot().map.holes[0].turn, 0.1)
  assert.equal(editor.getSnapshot().notice, 'A hole must be fully on one road')
  editor.dragTurn(0.05)
  assert.equal(editor.getSnapshot().notice, '')
  editor.endDrag()
  assert.equal(editor.getSnapshot().map.holes[0].turn, 0.05)
})

test('dragTurn does nothing without a selected thing, and with a turn that is no number', () => {
  const start = oneOfEach()
  const editor = createEditor(start)
  editor.dragTurn(1)
  editor.select('a')
  editor.dragTurn(1)
  editor.select('o')
  editor.dragTurn(Number.NaN)
  editor.endDrag()
  assert.equal(editor.getSnapshot().map, start)
})

// -- Copy --

test('copy of an object: a new id, all else equal, beside the first one, selected, one step', () => {
  const tree = { ...thing('o', 'Tree_Pine', 10, 5, 1.2), turn: 2, seed: 9 }
  const start = withThings(tree)
  const editor = createEditor(start)
  editor.select('o')
  editor.copy()
  const [first, second] = editor.getSnapshot().map.objects
  assert.equal(first, tree)
  assert.notEqual(second.id, 'o')
  // The width of the box of a tree is that of its crown
  assert.deepEqual(second, { ...tree, id: second.id, x: 10 + (2 * 2.9 * 1.2 + 0.5) })
  assert.deepEqual(editor.getSnapshot().selection, { item: second.id })
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a second copy copies the new one, so copies make a row', () => {
  const editor = createEditor(withThings(thing('o', 'Rock_Single_A', 0, 0)))
  editor.select('o')
  editor.copy()
  editor.copy()
  const step = 2 * 0.925 + 0.5
  assert.deepEqual(editor.getSnapshot().map.objects.map(({ x }) => Math.round(x * 1000) / 1000), [0, step, 2 * step].map((x) => Math.round(x * 1000) / 1000))
})

test('copy at the limit of the place goes to -x', () => {
  // The start of the wall would still be inside the limit at +x, but its last piece would not
  const edge = LIMITS.coordinate
  const wall = wallAt('w', edge - 20, 50)
  const editor = createEditor({ ...withThings(thing('o', 'Rock_Single_A', edge - 1, 0)), walls: [wall] })
  editor.select('o')
  editor.copy()
  assert.ok(Math.abs(editor.getSnapshot().map.objects[1].x - (edge - 1 - (2 * 0.925 + 0.5))) < 1e-6)
  editor.select('w')
  editor.copy()
  const { minX, maxX } = areaOf(wall)
  assert.ok(Math.abs(editor.getSnapshot().map.walls[1].x - (edge - 20 - (maxX - minX + 0.5))) < 1e-6)
  assert.ok(readMap(editor.getSnapshot().map).problems.every(({ level }) => level !== 'error'))
})

test('copy of a wall: beside it, by the width of its box and 0.5 m', () => {
  const wall = wallAt('w', 20, 20)
  const editor = createEditor({ ...emptyMap(), walls: [wall] })
  editor.select('w')
  editor.copy()
  const [, second] = editor.getSnapshot().map.walls
  const { minX, maxX } = areaOf(wall)
  assert.notEqual(second.id, 'w')
  assert.deepEqual(second, { ...wall, id: second.id, x: 20 + (maxX - minX + 0.5) })
  assert.deepEqual(editor.getSnapshot().selection, { item: second.id })
})

test('copy of a hole goes along the road, forward first', () => {
  const editor = createEditor({ ...emptyMap(), roads: [straight], holes: [holeAt('h', 0, -28, 0.3)] })
  editor.select('h')
  editor.copy()
  const [, second] = editor.getSnapshot().map.holes
  assert.deepEqual([second.asset, second.z, second.turn], ['Road_Pothole', -28, 0.3])
  assert.ok(Math.abs(second.x - (0.8 + 0.5)) < 1e-9, String(second.x))
  assert.deepEqual(editor.getSnapshot().selection, { item: second.id })
  // The next one from the new one: a row
  editor.copy()
  assert.ok(Math.abs(editor.getSnapshot().map.holes[2].x - 2 * 1.3) < 1e-9)
  editor.undo()
  editor.undo()
  assert.equal(editor.getSnapshot().map.holes.length, 1)
})

test('at the end of the road the copy of a hole goes back, and not on another hole', () => {
  const editor = createEditor({ ...emptyMap(), roads: [straight], holes: [holeAt('h', 58, -30), holeAt('i', 59.3, -30)] })
  editor.select('i')
  editor.copy()
  const x = editor.getSnapshot().map.holes[2].x
  assert.ok(x <= 58 - 0.8 && x > 55, String(x))
})

test('copy of a hole on a bend turns with the road', () => {
  const bend = asphalt('a', 10.6, [[-20, 0], [0, 0], [14, -6], [20, -20]])
  const at: Point = [0, 0]
  const hole = holeAt('h', at[0], at[1], turnOfRoad(bend.points, at), 'Road_Pothole_Giant')
  const editor = createEditor({ ...emptyMap(), roads: [bend], holes: [hole] })
  editor.select('h')
  for (let i = 0; i < 4; i++) editor.copy()
  const { holes } = editor.getSnapshot().map
  assert.equal(holes.length, 5)
  for (const next of holes) {
    assert.ok(Math.abs(next.turn - turnOfRoad(bend.points, [next.x, next.z])) < 0.05, `${next.turn}`)
    assert.equal(roadOfHole(next, [bend], [], FLAT)?.id, 'a')
  }
  assert.ok(holes[4].turn > holes[0].turn + 0.3)
})

test('no room on the road gives a notice and no step; a hole off the roads too', () => {
  for (const roads of [[asphalt('a', 10.6, [[-1, -30], [1, -30]])], []]) {
    const start = { ...emptyMap(), roads, holes: [holeAt('h', 0, -30)] }
    const editor = createEditor(start)
    editor.select('h')
    editor.copy()
    assert.equal(editor.getSnapshot().notice, 'No room for a copy on this road')
    assert.equal(editor.getSnapshot().map, start)
    assert.equal(editor.getSnapshot().canUndo, false)
  }
})

test('the notice "No room for a copy" goes away with Delete, for one thing and for a group', () => {
  // A road too short for a second hole, and two rocks too far apart for a second pair
  const one = createEditor({ ...emptyMap(), roads: [asphalt('a', 10.6, [[-1, -30], [1, -30]])], holes: [holeAt('h', 0, -30)] })
  one.select('h')
  const apart = 0.75 * LIMITS.coordinate
  const group = createEditor(withThings(thing('a', 'Rock_Single_A', -apart, 0), thing('b', 'Rock_Single_A', apart, 0)))
  group.choose(['a', 'b'])
  for (const [editor, text] of [[one, 'No room for a copy on this road'], [group, 'No room for a copy']] satisfies [Editor, string][]) {
    editor.copy()
    assert.equal(editor.getSnapshot().notice, text)
    editor.remove()
    assert.deepEqual([editor.getSnapshot().notice, editor.getSnapshot().canUndo], ['', true])
  }
})

test('the copy of a hole stays on the road of the first one, under a bridge and on it', () => {
  const { bridges } = bridgesOf({ roads: crossing })
  // The lower road goes along x under the deck, which is 8 m wide around x = 0
  for (const [id, hole] of [['lower', holeAt('h', -5, 0)], ['deck', holeAt('h', 0, -3, -Math.PI / 2)]] as const) {
    const editor = createEditor({ ...emptyMap(), roads: crossing, holes: [hole] })
    editor.select('h')
    for (let i = 0; i < 6; i++) editor.copy(bridges)
    const { holes } = editor.getSnapshot().map
    assert.equal(holes.length, 7, id)
    assert.deepEqual(holes.map((next) => roadOfHole(next, crossing, bridges, FLAT)?.id), Array(7).fill(id), id)
  }
})

// Opened again, a saved map is refused as a whole when one thing is outside the limit
const reread = (editor: Editor) => readMap(JSON.parse(JSON.stringify(editor.getSnapshot().map))).map
const noCopy = (start: MapFile, id: string) => {
  const editor = createEditor(start)
  editor.select(id)
  editor.copy()
  const { map, notice, canUndo, selection } = editor.getSnapshot()
  assert.equal(map, start)
  assert.deepEqual([notice, canUndo, selection], ['No room for a copy', false, { item: id }])
  assert.ok(reread(editor))
}

test('an object that fits on neither side of the limit gets no copy', () => {
  // Only a file can hold such a scale: the copy would be further away than the map is wide
  const edge = LIMITS.coordinate
  for (const x of [1 - edge, 0, edge - 1]) noCopy(withThings(thing('o', 'Rock_Single_A', x, 0, 2 * edge)), 'o')
})

test('a wall that fits on neither side of the limit gets no copy', () => {
  // From a file, its last piece is already past the limit toward +Z or -Z, and so would be that of a copy
  for (const way of [1, -1]) noCopy({ ...emptyMap(), walls: [{ ...wallAt('w', 0, (LIMITS.coordinate - 1) * way), turn: -way * Math.PI / 2 }] }, 'w')
})

test('the copy of a hole stays inside the limit, on a road that bulges past it', () => {
  // All points are inside; the curve between them is not
  const edge = LIMITS.coordinate
  for (const way of [1, -1]) {
    const road = asphalt('a', 10.6, [[(edge - 50) * way, -100], [(edge - 1) * way, 0], [(edge - 1) * way, 40]])
    const at: Point = [(edge - 2.5) * way, -19]
    const editor = createEditor({ ...emptyMap(), roads: [road], holes: [holeAt('h', at[0], at[1], turnOfRoad(road.points, at))] })
    editor.select('h')
    for (let i = 0; i < 6; i++) editor.copy()
    assert.equal(reread(editor)?.holes.length, 7, `${way}`)
  }
})

test('copy at a limit gives the notice of that limit and no step', () => {
  const many = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i))
  const full: [MapFile, string][] = [
    [withThings(...many(LIMITS.objects, (i) => thing(`o${i}`, 'Rock_Single_A', 0, 0))), `No more than ${LIMITS.objects} objects`],
    [{ ...emptyMap(), roads: [straight], holes: many(LIMITS.holes, (i) => holeAt(`o${i}`, 0, -30)) }, `No more than ${LIMITS.holes} holes`],
    [{ ...emptyMap(), walls: many(LIMITS.walls, (i) => wallAt(`o${i}`, 0, 0)) }, `No more than ${LIMITS.walls} walls`],
    [{ ...emptyMap(), walls: many(LIMITS.allPieces / LIMITS.wallPieces, (i) => ({ ...wallAt(`o${i}`, 0, 0), pieces: many(LIMITS.wallPieces, () => 'Straight') })) }, `No more than ${LIMITS.allPieces} wall pieces in the map`],
  ]
  for (const [start, notice] of full) {
    const editor = createEditor(start)
    editor.select('o0')
    editor.copy()
    assert.deepEqual([editor.getSnapshot().notice, editor.getSnapshot().canUndo], [notice, false])
    assert.equal(editor.getSnapshot().map, start)
  }
})

test('no copy of a road or a gate, and none with nothing selected', () => {
  const start = oneOfEach()
  const editor = createEditor(start)
  editor.copy()
  for (const id of ['a', 'g']) {
    editor.select(id)
    editor.copy()
  }
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

// -- Extend --

/** A dirt road 'a', 3 m wide, between two others, with its start 0 m and its end 2 m high. */
const hill: Road = { id: 'a', surface: 'dirt', width: 3, points: [[0, 0], [20, 0], [40, 0, 2]] }
const extendable = () => {
  const start = { ...emptyMap(), roads: [asphalt('first', 10.6, [[-200, 50], [200, 50]]), hill, asphalt('last', 10.6, [[-200, 90], [200, 90]])] }
  const editor = createEditor(start)
  editor.select('a')
  return { editor, start }
}

test('extend from the end: the same road gets longer, one step for all points', () => {
  const { editor, start } = extendable()
  editor.extend('end')
  const state = editor.getSnapshot()
  assert.deepEqual([state.tool, state.extending, state.selection, state.draft, state.canUndo, state.canRedo], ['dirt', { road: 'a', end: 'end' }, undefined, [[40, 0, 2]], false, false])
  click(editor, [60, 0])
  assert.equal(editor.getSnapshot().canUndo, true)
  click(editor, [80, 10])
  assert.equal(editor.getSnapshot().map, start)
  editor.finish()
  const after = editor.getSnapshot()
  assert.deepEqual(after.map.roads[1], { ...hill, points: [...hill.points, [60, 0, 2], [80, 10, 2]] })
  assert.deepEqual(after.map.roads.map(({ id }) => id), ['first', 'a', 'last'])
  assert.deepEqual([after.tool, after.extending, after.selection, after.draft], ['select', undefined, { road: 'a' }, []])
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('the second click of a double click on a (+) adds no point and does not end the extend', () => {
  const ends: ['start' | 'end', Point][] = [['start', [-2, 0]], ['end', [42, 0]]]
  for (const [end, plus] of ends) {
    const { editor, start } = extendable()
    editor.extend(end, { at: plus, tolerance: 1, time: (time += 1000) })
    editor.press(plus, 1, time + 100)
    const state = editor.getSnapshot()
    assert.deepEqual([state.draft.length, state.extending], [1, { road: 'a', end }])
    assert.equal(state.map, start)
    // All clicks after it work as always
    click(editor, plus)
    assert.equal(editor.getSnapshot().draft.length, 2)
  }
})

test('a quick click away from the (+) is a click of its own', () => {
  const { editor } = extendable()
  editor.extend('end', { at: [42, 0], tolerance: 1, time: (time += 1000) })
  editor.press([60, 0], 1, time + 100)
  assert.equal(editor.getSnapshot().draft.length, 2)
})

test('extend from the start puts the new points first, in the order along the road, without a third number at height 0', () => {
  const { editor } = extendable()
  editor.extend('start')
  click(editor, [-20, 0])
  double(editor, [-40, 10])
  const after = editor.getSnapshot()
  assert.deepEqual(after.map.roads[1].points, [[-40, 10], [-20, 0], ...hill.points])
  assert.deepEqual([after.tool, after.selection], ['select', { road: 'a' }])
})

test('Backspace takes the last new point, and with none left it ends extending', () => {
  const { editor, start } = extendable()
  editor.extend('end')
  click(editor, [60, 0])
  click(editor, [80, 0])
  editor.remove()
  assert.deepEqual(editor.getSnapshot().draft, [[40, 0, 2], [60, 0, 2]])
  editor.remove()
  editor.remove()
  const state = editor.getSnapshot()
  assert.deepEqual([state.extending, state.draft, state.tool, state.selection], [undefined, [], 'select', { road: 'a' }])
  assert.equal(state.map, start)
})

test('Escape changes nothing, and Enter or another end with no new point is no step', () => {
  for (const end of ['escape', 'finish'] as const) {
    const { editor, start } = extendable()
    editor.extend('end')
    if (end === 'escape') click(editor, [60, 0])
    editor[end]()
    const state = editor.getSnapshot()
    assert.deepEqual([state.extending, state.draft, state.tool, state.selection, state.canUndo], [undefined, [], 'select', { road: 'a' }, false], end)
    assert.equal(state.map, start, end)
  }
})

test('undo in the middle of extending drops the new points and leaves the map', () => {
  const { editor, start } = extendable()
  editor.setRoad({ width: 5 })
  const { map } = editor.getSnapshot()
  editor.extend('end')
  click(editor, [60, 0])
  click(editor, [80, 0])
  editor.undo()
  const state = editor.getSnapshot()
  assert.deepEqual([state.extending, state.draft, state.tool, state.selection], [undefined, [], 'select', { road: 'a' }])
  assert.equal(state.map, map)
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
})

test('undo with no new point is a normal undo, and extending is gone with the road', () => {
  const editor = withRoad()
  editor.select(roads(editor)[0].id)
  editor.extend('end')
  editor.undo()
  const state = editor.getSnapshot()
  assert.deepEqual([roads(editor), state.extending, state.draft, state.tool, state.selection], [[], undefined, [], 'select', undefined])
})

test('another tool in the middle of extending ends it, as it ends a new road', () => {
  const { editor } = extendable()
  editor.extend('end')
  click(editor, [60, 0])
  editor.setTool('object')
  const state = editor.getSnapshot()
  assert.equal(state.map.roads[1].points.length, 4)
  assert.deepEqual([state.extending, state.draft, state.tool, state.selection], [undefined, [], 'object', undefined])
})

test('another selection in the middle of extending ends it too', () => {
  const { editor } = extendable()
  editor.extend('end')
  click(editor, [60, 0])
  editor.select('first')
  const state = editor.getSnapshot()
  assert.equal(state.map.roads[1].points.length, 4)
  assert.deepEqual([state.extending, state.tool, state.selection], [undefined, 'select', { road: 'first' }])
})

test('extending past a limit of points or length gives the notice, and the road is not broken', () => {
  const long = Array.from({ length: LIMITS.roadPoints }, (_, i): RoadPoint => [i * 2 - 500, 0])
  // 25 parts from one side to the other are the whole length
  const side = LIMITS.length / 50
  for (const [points, at, notice] of [
    [long, [600, 0], `No more than ${LIMITS.roadPoints} points in one road`],
    [Array.from({ length: 26 }, (_, i): RoadPoint => [i % 2 ? side : -side, i]), [-side - 500, 0], `Roads can be ${LIMITS.length} m long together`],
  ] as const) {
    const start = { ...emptyMap(), roads: [asphalt('a', 10.6, [...points])] }
    const editor = createEditor(start)
    editor.select('a')
    editor.extend('end')
    click(editor, [at[0], at[1]])
    assert.deepEqual([editor.getSnapshot().notice, editor.getSnapshot().draft.length], [notice, 1])
    editor.finish()
    assert.equal(editor.getSnapshot().map, start)
  }
})

test('only a selected road of two points or more can be extended', () => {
  const start = { ...oneOfEach(), roads: [straight, asphalt('dot', 10.6, [[0, 90]])] }
  const editor = createEditor(start)
  editor.extend('end')
  for (const id of ['o', 'dot']) {
    editor.select(id)
    editor.extend('end')
    assert.deepEqual([editor.getSnapshot().tool, editor.getSnapshot().extending], ['select', undefined], id)
  }
})

// -- Several objects --

// Boxes on X: a from -0.925 to 0.925, b (the crown) from 7.1 to 12.9, c from 19.075 to 20.925
const trio = () => [thing('a', 'Rock_Single_A', 0, -50), thing('b', 'Tree_Pine', 10, -45), thing('c', 'Rock_Single_A', 20, -55)]
const chosenTrio = (patch: Partial<MapFile> = {}) => {
  const editor = createEditor({ ...emptyMap(), objects: trio(), ...patch }, seeded())
  editor.choose(['a', 'b', 'c'])
  return editor
}
const spots = (editor: Editor) => editor.getSnapshot().map.objects.map(({ x, z }) => [x, z])
const choice = (editor: Editor) => [editor.getSnapshot().chosen, editor.getSnapshot().selection]

test('choose takes several objects, one object becomes the selection, and it ends another tool', () => {
  const editor = createEditor({ ...emptyMap(), objects: trio() })
  editor.setTool('brush')
  editor.choose(['c', 'a'])
  assert.deepEqual(choice(editor), [['a', 'c'], undefined])
  assert.equal(editor.getSnapshot().tool, 'select')
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.choose(['b'])
  assert.deepEqual(choice(editor), [[], { item: 'b' }])
  editor.choose([])
  assert.deepEqual(choice(editor), [[], undefined])
})

test('ids of roads, walls, holes and gates are not taken', () => {
  // Its own road id: the one of `straight` is the id of an object here
  const editor = createEditor({ ...oneOfEach(), roads: [{ ...straight, id: 'r' }], objects: trio() })
  editor.choose(['a', 'r', 'h', 'g', 'w', 'b', 'none'])
  assert.deepEqual(choice(editor), [['a', 'b'], undefined])
  editor.choose(['h', 'g', 'w', 'r', 'c'])
  assert.deepEqual(choice(editor), [[], { item: 'c' }])
})

test('a drag of one chosen object moves all by the same metres, as one undo step', () => {
  const editor = chosenTrio()
  const before = spots(editor)
  assert.equal(editor.press([0.5, -50], 1, 0), 'item')
  assert.deepEqual(choice(editor), [['a', 'b', 'c'], undefined])
  editor.dragTo([5.5, -48])
  editor.dragTo([7.5, -47])
  editor.endDrag()
  assert.deepEqual(spots(editor), before.map(([x, z]) => [x + 7, z + 3]))
  assert.deepEqual(choice(editor), [['a', 'b', 'c'], undefined])
  editor.undo()
  assert.deepEqual(spots(editor), before)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a click on a chosen object keeps the choice; a drag back to the start is no undo step', () => {
  const editor = chosenTrio()
  const map = editor.getSnapshot().map
  click(editor, [10, -45])
  editor.endDrag()
  assert.deepEqual(choice(editor), [['a', 'b', 'c'], undefined])
  editor.press([10, -45], 1, (time += 1000))
  editor.dragTo([30, -45])
  editor.dragTo([10, -45])
  editor.endDrag()
  assert.equal(editor.getSnapshot().map, map)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a dragged group stops at the limit of the map and keeps its distances', () => {
  const edge = LIMITS.coordinate
  const editor = createEditor(withThings(thing('a', 'Rock_Single_A', edge - 10, 10 - edge), thing('b', 'Rock_Single_A', edge - 4.7, 20 - edge)))
  editor.choose(['a', 'b'])
  editor.press([edge - 10, 10 - edge], 1, 0)
  editor.dragTo([edge + 500, -edge - 500])
  editor.endDrag()
  const [a, b] = editor.getSnapshot().map.objects
  assert.deepEqual([b.x, a.z], [edge, -edge])
  assert.ok(Math.abs(b.x - a.x - 5.3) < 1e-6 && Math.abs(b.z - a.z - 10) < 1e-6)
  assert.ok(readMap(editor.getSnapshot().map).problems.every(({ level }) => level !== 'error'))
})

test('a copy of a group: new ids, all beside the group, chosen, one undo step', () => {
  const editor = chosenTrio()
  editor.copy()
  const all = editor.getSnapshot().map.objects
  assert.equal(all.length, 6)
  const copies = all.slice(3)
  assert.equal(new Set(all.map(({ id }) => id)).size, 6)
  assert.deepEqual(choice(editor), [copies.map(({ id }) => id), undefined])
  // The width of the whole group and 0.5 m
  const way = 20.925 + 0.925 + 0.5
  copies.forEach((copy, i) => assert.deepEqual(copy, { ...all[i], id: copy.id, x: all[i].x + way }))
  editor.undo()
  assert.equal(editor.getSnapshot().map.objects.length, 3)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a copy of a group at the limit of the map goes to -x, and with no room on both sides to nowhere', () => {
  const edge = LIMITS.coordinate
  const editor = createEditor(withThings(thing('a', 'Rock_Single_A', edge - 10, 0), thing('b', 'Rock_Single_A', edge - 2, 0)))
  editor.choose(['a', 'b'])
  editor.copy()
  const [a, b, c, d] = editor.getSnapshot().map.objects
  assert.ok(Math.abs(a.x - c.x - 10.35) < 1e-6 && Math.abs(d.x - c.x - (b.x - a.x)) < 1e-6)

  const wide = createEditor(withThings(thing('a', 'Rock_Single_A', -0.75 * edge, 0), thing('b', 'Rock_Single_A', 0.75 * edge, 0)))
  wide.choose(['a', 'b'])
  wide.copy()
  const { map, notice, canUndo, chosen } = wide.getSnapshot()
  assert.deepEqual([map.objects.length, notice, canUndo, chosen], [2, 'No room for a copy', false, ['a', 'b']])
})

test('at the object limit no part of a group is copied', () => {
  const editor = createEditor(withThings(...Array.from({ length: LIMITS.objects - 1 }, (_, i) => thing(`o${i}`, 'Rock_Single_A', 0, 0))))
  editor.choose(['o0', 'o1'])
  editor.copy()
  const { map, notice, canUndo } = editor.getSnapshot()
  assert.deepEqual([map.objects.length, notice, canUndo], [LIMITS.objects - 1, `No more than ${LIMITS.objects} objects`, false])
})

test('Delete removes all chosen objects as one undo step', () => {
  const editor = chosenTrio({ objects: [...trio(), thing('d', 'Rock_Single_A', 50, -50)] })
  editor.remove()
  assert.deepEqual(editor.getSnapshot().map.objects.map(({ id }) => id), ['d'])
  assert.deepEqual(choice(editor), [[], undefined])
  editor.undo()
  assert.equal(editor.getSnapshot().map.objects.length, 4)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('undo in the middle of a drag of a group gives the map from before, and the drag does not go on', () => {
  const editor = chosenTrio()
  const map = editor.getSnapshot().map
  editor.press([0, -50], 1, 0)
  editor.dragTo([30, -50])
  editor.undo()
  assert.equal(editor.getSnapshot().map, map)
  editor.dragTo([60, -50])
  editor.endDrag()
  assert.equal(editor.getSnapshot().map, map)
  assert.equal(editor.getSnapshot().canUndo, false)
  assert.equal(editor.getSnapshot().canRedo, true)
})

test('undo and redo keep the ids of the choice that are still there', () => {
  const editor = chosenTrio()
  editor.copy()
  const copies = editor.getSnapshot().chosen
  editor.undo()
  assert.deepEqual(choice(editor), [[], undefined])
  editor.redo()
  editor.choose(['a', copies[0]])
  editor.undo()
  // One is left: the normal selection
  assert.deepEqual(choice(editor), [[], { item: 'a' }])
  editor.redo()
  editor.choose(['a', 'b'])
  editor.press([0, -50], 1, (time += 1000))
  editor.dragTo([1, -50])
  editor.endDrag()
  editor.undo()
  assert.deepEqual(choice(editor), [['a', 'b'], undefined])
})

test('empty ground, Escape, another tool, select, another thing and a new map end the choice', () => {
  const ends: [string, (editor: Editor) => void, Selection | undefined][] = [
    ['empty ground', (editor) => click(editor, [100, -100]), undefined],
    ['Escape', (editor) => editor.escape(), undefined],
    ['another tool', (editor) => editor.setTool('brush'), undefined],
    ['select', (editor) => editor.select('c'), { item: 'c' }],
    ['a thing that is not chosen', (editor) => click(editor, [20, -55]), { item: 'c' }],
    ['a new map', (editor) => editor.newMap(), undefined],
  ]
  for (const [what, end, selection] of ends) {
    const editor = createEditor(withThings(...trio()))
    editor.choose(['a', 'b'])
    end(editor)
    assert.deepEqual(choice(editor), [[], selection], what)
  }
  const editor = createEditor(withThings(...trio()))
  editor.choose(['a', 'b'])
  editor.setTool('select')
  assert.deepEqual(editor.getSnapshot().chosen, ['a', 'b'])
})

test('an id twice in the map does not break the choice', () => {
  const editor = createEditor(withThings(thing('a', 'Rock_Single_A', 0, -50), thing('a', 'Rock_Single_A', 5, -50), thing('b', 'Tree_Pine', 10, -45)))
  editor.choose(['a', 'b'])
  assert.deepEqual(editor.getSnapshot().chosen, ['a', 'a', 'b'])
  editor.press([5, -50], 1, 0)
  editor.dragTo([6, -50])
  editor.endDrag()
  assert.deepEqual(spots(editor), [[1, -50], [6, -50], [11, -45]])
  editor.copy()
  assert.equal(new Set(editor.getSnapshot().map.objects.slice(3).map(({ id }) => id)).size, 3)
  editor.remove()
  assert.equal(editor.getSnapshot().map.objects.length, 3)
})

test('a slanted row ends at the limit of the map, on the pulled line', () => {
  const editor = createEditor(emptyMap(), seeded())
  editor.setTool('row')
  editor.setRowGap(20)
  const from = LIMITS.coordinate - 100
  editor.press([from, -60], 1, (time += 1000))
  editor.paintTo([from + 500, 40])
  editor.endDrag()
  const { objects } = editor.getSnapshot().map
  // 1 m of z for each 5 m of x; the next object would stand 17 m past the limit
  assert.equal(objects.length, 6)
  for (const { x, z } of objects) {
    assert.ok(Math.abs(z - (-60 + (x - from) / 5)) < 1e-6, `${x} ${z}`)
    assert.ok(x <= LIMITS.coordinate && Math.abs(z) <= LIMITS.coordinate, `${x} ${z}`)
  }
})

// -- A road drawn by hand --

/** The press at the first place, then the mouse at the others, with the button still down. */
const drag = (editor: Editor, [from, ...places]: Point[]) => {
  click(editor, from)
  for (const at of places) editor.paintTo(at)
}
const roadPointsOf = (editor: Editor) => roads(editor).map((road) => road.points)

test('a press of a road tool can go on as a drag; a double click and a refused point cannot', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  assert.equal(click(editor, [0, 0]), 'stroke')
  // On the last point: no point is added, and a drag can go on from it
  assert.equal(click(editor, [0.5, 0]), 'stroke')
  assert.equal(click(editor, [30, 0]), 'stroke')
  assert.equal(editor.press([30, 0], 1, time + 100), 'done')
  assert.deepEqual(roadPointsOf(editor), [[[0, 0], [30, 0]]])

  const full = createEditor({ ...emptyMap(), roads: Array.from({ length: LIMITS.roads }, (_, i) => asphalt(`r${i}`, 4, [[i, 0], [i, 10]])) })
  full.setTool('asphalt')
  assert.equal(click(full, [0, 50]), 'done')
  assert.equal(full.getSnapshot().notice, `No more than ${LIMITS.roads} roads`)
  full.paintTo([0, 80])
  full.endDrag()
  assert.deepEqual([full.getSnapshot().draft, full.getSnapshot().drawing, full.getSnapshot().map.roads.length], [[], false, LIMITS.roads])
})

test('a road drawn by hand: the release ends it as Enter does, as one undo step', () => {
  const editor = createEditor()
  const start = editor.getSnapshot().map
  editor.setTool('asphalt')
  drag(editor, [[0, 0], [20, 0], [20, 20]])
  const state = editor.getSnapshot()
  assert.deepEqual([state.drawing, state.draft, state.map === start], [true, [[0, 0], [20, 0], [20, 20]], true])
  editor.endDrag()
  const after = editor.getSnapshot()
  assert.deepEqual(after.map.roads.map(({ surface, width, points }) => [surface, width, points]), [['asphalt', WIDTHS.asphalt, [[0, 0], [20, 0], [20, 20]]]])
  assert.deepEqual([after.draft, after.drawing, after.tool, after.selection, after.notice], [[], false, 'asphalt', { road: after.map.roads[0].id }, ''])
  editor.paintTo([50, 50])
  assert.equal(editor.getSnapshot(), after)
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.redo()
  assert.equal(editor.getSnapshot().map, after.map)
  // A drag is no click: a quick press at its press is a point of the next road
  assert.equal(editor.press([0, 0], 1, time + 100), 'stroke')
  assert.deepEqual(editor.getSnapshot().draft, [[0, 0]])
})

test('a press that does not move is a click', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [0, 0])
  editor.endDrag()
  assert.deepEqual([editor.getSnapshot().draft, roadPointsOf(editor)], [[[0, 0]], []])
  drag(editor, [[20, 0], [20.5, 0.5]])
  assert.equal(editor.getSnapshot().drawing, false)
  editor.endDrag()
  assert.deepEqual([editor.getSnapshot().draft, roadPointsOf(editor)], [[[0, 0], [20, 0]], []])
  // Just out of the reach of a click and back, with no point kept: still a click
  drag(editor, [[40, 0], [41.2, 0]])
  assert.equal(editor.getSnapshot().drawing, true)
  editor.paintTo([40.5, 0])
  assert.equal(editor.getSnapshot().drawing, false)
  editor.endDrag()
  assert.deepEqual([editor.getSnapshot().draft, roadPointsOf(editor)], [[[0, 0], [20, 0], [40, 0]], []])
})

test('two clicks, then a drag from another place: one road with all of it, one undo step', () => {
  const editor = createEditor()
  const start = editor.getSnapshot().map
  editor.setTool('dirt')
  for (const at of [[0, 0], [30, 0]] as Point[]) {
    click(editor, at)
    editor.endDrag()
  }
  drag(editor, [[50, 10], [80, 10], [80, 40]])
  editor.endDrag()
  assert.deepEqual(roadPointsOf(editor), [[[0, 0], [30, 0], [50, 10], [80, 10], [80, 40]]])
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('extend at both ends by hand, from the (+) or with a press: the height of the end stays, one undo step', () => {
  const cases: ['start' | 'end', Point, boolean, RoadPoint[]][] = [
    ['end', [42, 0], true, [...hill.points, [60, 0, 2], [60, 30, 2]]],
    ['end', [42, 0], false, [...hill.points, [42, 0, 2], [60, 0, 2], [60, 30, 2]]],
    ['start', [-2, 0], true, [[-20, 30], [-20, 0], ...hill.points]],
    ['start', [-2, 0], false, [[-20, 30], [-20, 0], [-2, 0], ...hill.points]],
  ]
  for (const [end, plus, onPlus, expected] of cases) {
    const { editor, start } = extendable()
    editor.extend(end, onPlus ? { at: plus, tolerance: 1, time: (time += 1000) } : undefined)
    if (!onPlus) click(editor, plus)
    const x = end === 'end' ? 60 : -20
    editor.paintTo([x, 0])
    editor.paintTo([x, 30])
    assert.deepEqual([editor.getSnapshot().drawing, editor.getSnapshot().map === start], [true, true])
    editor.endDrag()
    const after = editor.getSnapshot()
    assert.deepEqual(after.map.roads[1].points, expected, `${end} ${onPlus}`)
    assert.deepEqual([after.tool, after.extending, after.selection, after.draft, after.drawing], ['select', undefined, { road: 'a' }, [], false])
    editor.undo()
    assert.equal(editor.getSnapshot().map, start)
    assert.equal(editor.getSnapshot().canUndo, false)
  }
})

test('the map with the road being drawn holds the road that the release makes; the saved map has nothing yet', () => {
  const editor = createEditor()
  const start = editor.getSnapshot().map
  editor.setTool('dirt')
  click(editor, [0, 0])
  // One point is no road
  assert.equal(mapWithDraft(editor.getSnapshot()), start)
  editor.endDrag()
  drag(editor, [[20, 0], [20, 20]])
  const shown = mapWithDraft(editor.getSnapshot())
  assert.deepEqual([editor.getSnapshot().map === start, start.roads], [true, []])
  editor.endDrag()
  const [road] = roads(editor)
  assert.deepEqual(shown.roads, [{ ...road, id: shown.roads[0].id }])

  // A road that gets longer is shown as one road, under its own id
  const { editor: other, start: before } = extendable()
  other.extend('start', { at: [-2, 0], tolerance: 1, time: (time += 1000) })
  other.paintTo([-20, 0])
  other.paintTo([-20, 30])
  const longer = mapWithDraft(other.getSnapshot())
  assert.equal(other.getSnapshot().map, before)
  other.endDrag()
  assert.deepEqual(longer.roads, other.getSnapshot().map.roads)
  assert.equal(longer.roads[0], before.roads[0])
})

test('Escape during a drag: the draft is as before the press, and the drag does nothing more', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  for (const at of [[0, 0], [30, 0]] as Point[]) {
    click(editor, at)
    editor.endDrag()
  }
  const before = editor.getSnapshot()
  drag(editor, [[50, 0], [50, 30]])
  editor.escape()
  const after = editor.getSnapshot()
  assert.deepEqual([after.draft, after.drawing, after.tool, after.map === before.map], [before.draft, false, 'asphalt', true])
  editor.paintTo([80, 80])
  editor.endDrag()
  assert.equal(editor.getSnapshot(), after)
  // The next press near the last one is not a double click
  assert.equal(editor.press([50, 0], 1, time + 100), 'stroke')

  // From the (+): the extend stays, with its end point only
  const { editor: other, start } = extendable()
  other.extend('end', { at: [42, 0], tolerance: 1, time: (time += 1000) })
  other.paintTo([60, 0])
  other.escape()
  other.paintTo([80, 0])
  other.endDrag()
  assert.deepEqual([other.getSnapshot().draft, other.getSnapshot().extending, other.getSnapshot().map === start], [[[40, 0, 2]], { road: 'a', end: 'end' }, true])
})

test('a lost pointer takes away what the drag has drawn, and nothing else', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [0, 0])
  editor.dropHand()
  editor.endDrag()
  assert.deepEqual(editor.getSnapshot().draft, [[0, 0]])
  drag(editor, [[30, 0], [30, 30]])
  editor.dropHand()
  const after = editor.getSnapshot()
  assert.deepEqual([after.draft, after.drawing, after.map.roads], [[[0, 0]], false, []])
  editor.paintTo([60, 60])
  editor.endDrag()
  assert.equal(editor.getSnapshot(), after)
})

test('Enter, a tool change and undo end a drag once, and it does nothing more', () => {
  const ends: [string, (editor: Editor) => void, number][] = [
    ['Enter', (editor) => editor.finish(), 1],
    ['another road tool', (editor) => editor.setTool('dirt'), 1],
    ['Select', (editor) => editor.setTool('select'), 1],
    ['undo', (editor) => editor.undo(), 0],
  ]
  for (const [name, end, count] of ends) {
    const editor = createEditor()
    editor.setTool('asphalt')
    drag(editor, [[0, 0], [30, 0]])
    end(editor)
    const after = editor.getSnapshot()
    editor.paintTo([60, 30])
    editor.endDrag()
    assert.equal(editor.getSnapshot(), after, name)
    assert.deepEqual([after.map.roads.length, after.draft, after.drawing], [count, [], false], name)
    // Made once: one step there and back
    if (count) editor.undo()
    else editor.redo()
    assert.equal(roads(editor).length, 1 - count, name)
  }
})

test('Backspace during a drag does nothing: the last point is under the mouse', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  drag(editor, [[0, 0], [30, 0]])
  const state = editor.getSnapshot()
  editor.remove()
  assert.equal(editor.getSnapshot(), state)
  editor.endDrag()
  assert.deepEqual(roadPointsOf(editor), [[[0, 0], [30, 0]]])
})

test('a drag past the limit of points: the road has the points up to there, and the message stays', () => {
  // A saw line keeps a point at each turn
  const saw = Array.from({ length: LIMITS.roadPoints + 20 }, (_, i): Point => [i * 3 - 800, i % 2 ? 20 : 0])
  const notice = `No more than ${LIMITS.roadPoints} points in one road`
  for (const end of ['endDrag', 'finish'] as const) {
    const editor = createEditor()
    editor.setTool('asphalt')
    drag(editor, saw)
    assert.deepEqual([editor.getSnapshot().draft.length, editor.getSnapshot().notice], [LIMITS.roadPoints, notice])
    editor[end]()
    const after = editor.getSnapshot()
    assert.deepEqual([roadPointsOf(editor), after.draft, after.notice], [[saw.slice(0, LIMITS.roadPoints)], [], notice], end)
  }
})

test('a drag past the limit of all points: the road has the points up to there, and the message stays', () => {
  // 20 points are free
  const editor = createEditor({ ...emptyMap(), roads: Array.from({ length: 10 }, (_, r) => asphalt(`r${r}`, 4, Array.from({ length: r < 9 ? LIMITS.roadPoints : LIMITS.roadPoints - 20 }, (_, i): RoadPoint => [i - 250, -100 - r * 20]))) })
  const saw = Array.from({ length: 40 }, (_, i): Point => [i * 3, i % 2 ? 520 : 500])
  const notice = `No more than ${LIMITS.allPoints} points in the map`
  editor.setTool('asphalt')
  drag(editor, saw)
  assert.deepEqual([editor.getSnapshot().draft, editor.getSnapshot().notice], [saw.slice(0, 20), notice])
  editor.endDrag()
  assert.deepEqual([roadPointsOf(editor).at(-1), editor.getSnapshot().draft, editor.getSnapshot().notice], [saw.slice(0, 20), [], notice])
})

/** An editor whose map leaves `left` metres of the length of all roads. */
const withRoom = (left: number) => {
  // 12 roads of 2 halves and 1 road of 1 half are the whole length
  const half = LIMITS.length / 25
  return createEditor({ ...emptyMap(), roads: Array.from({ length: 13 }, (_, i) => asphalt(`r${i}`, 4, [[-half, -100 - i * 20], [i < 12 ? half : -left, -100 - i * 20]])) })
}
const TOO_LONG = `Roads can be ${LIMITS.length} m long together`

test('a drag past the limit of length: the road ends at the last place still allowed, and the message stays', () => {
  const editor = withRoom(990)
  const start = editor.getSnapshot().map
  editor.setTool('asphalt')
  drag(editor, Array.from({ length: 151 }, (_, i): Point => [i * 10, 500]))
  assert.deepEqual([editor.getSnapshot().draft, editor.getSnapshot().notice], [[[0, 500], [990, 500]], TOO_LONG])
  editor.endDrag()
  const after = editor.getSnapshot()
  assert.deepEqual([roadPointsOf(editor).at(-1), after.draft, after.notice], [[[0, 500], [990, 500]], [], TOO_LONG])
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a first move past the limit of length: the pressed point stays, as after a click', () => {
  const editor = withRoom(5)
  editor.setTool('asphalt')
  drag(editor, [[0, 500], [40, 500]])
  editor.endDrag()
  assert.deepEqual([editor.getSnapshot().draft, editor.getSnapshot().notice], [[[0, 500]], TOO_LONG])
})

test('at the limit of length the shown road stays as it is, on a bend and on a curve too', () => {
  const bend = Array.from({ length: 111 }, (_, i): Point => (i <= 50 ? [i * 10, 500] : [500, i * 10]))
  // On a curve, the point that a move keeps is far behind the mouse
  const curve = Array.from({ length: 95 }, (_, i): Point => [300 * Math.sin(i / 30), 800 - 300 * Math.cos(i / 30)])
  for (const [name, path] of Object.entries({ bend, curve })) {
    for (let left = 5; left < 900; left += 7) {
      const editor = withRoom(left)
      editor.setTool('asphalt')
      click(editor, path[0])
      let shown = editor.getSnapshot().draft
      for (const at of path.slice(1)) {
        shown = editor.getSnapshot().draft
        editor.paintTo(at)
        if (editor.getSnapshot().notice) break
      }
      assert.deepEqual([editor.getSnapshot().draft, editor.getSnapshot().notice], [shown, TOO_LONG], `${name}, ${left} m`)
    }
  }
})

test('a drag out of the map runs along its border, with no point outside', () => {
  // Near two far corners of the map: along a whole border a road would be too long
  const edge = LIMITS.coordinate
  const low = edge - 2000
  for (const way of [1, -1]) {
    const to = ([x, z]: Point): Point => [x * way, z * way]
    const editor = createEditor()
    editor.setTool('asphalt')
    drag(editor, ([[edge - 100, low], [edge + 500, low], [edge + 500, low + 500], [edge + 500, edge + 1000], [edge - 4000, edge + 1000]] satisfies Point[]).map(to))
    editor.endDrag()
    // With a point 21 m before and after each corner that has a long part beside it
    const kept: Point[] = [[edge - 100, low], [edge - 21, low], [edge, low], [edge, low + 21], [edge, edge - 21], [edge, edge], [edge - 21, edge], [edge - 4000, edge]]
    assert.deepEqual(roadPointsOf(editor), [kept.map(to)], `${way}`)
  }
})

test('a drag back to its start, or with equal places: no two equal points next to each other', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  drag(editor, [[0, 0], [30, 0], [30, 0], [0, 0], [0, 0]])
  editor.endDrag()
  assert.deepEqual(roadPointsOf(editor), [[[0, 0], [30, 0], [0, 0]]])
  // From the last point of the draft: the press adds none, and the line starts at that point
  click(editor, [100, 0])
  editor.endDrag()
  drag(editor, [[100.5, 0], [100, 0], [130, 0]])
  editor.endDrag()
  assert.deepEqual(roadPointsOf(editor)[1], [[100, 0], [130, 0]])
})

// -- Land --

const cornerOf = (editor: Editor, column: number, row: number) => editor.getSnapshot().map.land?.find(([c, r]) => c === column && r === row)?.[2] ?? 0
/** One press of the Land tool. */
const paintLand = (editor: Editor, at: Point, patch: Partial<LandBrush> = {}) => {
  editor.setTool('land')
  editor.setLand({ mode: 'raise', radius: 8, step: 0.5, ...patch })
  assert.equal(click(editor, at), 'stroke')
  editor.endDrag()
}

test('a click with the Land tool paints once and is one undo step; Clear leaves no land field', () => {
  const editor = createEditor()
  paintLand(editor, [100, 100])
  assert.equal(cornerOf(editor, 25, 25), 0.5)
  editor.undo()
  assert.equal('land' in editor.getSnapshot().map, false)
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.redo()
  assert.equal(cornerOf(editor, 25, 25), 0.5)
  paintLand(editor, [100, 100], { mode: 'clear' })
  assert.equal('land' in editor.getSnapshot().map, false)
})

test('one press with many moves is one undo step, and Escape takes the stroke back', () => {
  const editor = createEditor()
  paintLand(editor, [100, 100])
  const before = editor.getSnapshot().map
  click(editor, [100, 100])
  editor.paintTo([140, 100])
  editor.paintTo([100, 100])
  assert.equal(cornerOf(editor, 25, 25), 1)
  assert.equal(editor.isDragging(), true)
  editor.escape()
  assert.equal(editor.getSnapshot().map, before)
  assert.equal(editor.getSnapshot().tool, 'land')
  click(editor, [100, 100])
  editor.paintTo([140, 100])
  editor.endDrag()
  assert.equal(cornerOf(editor, 35, 25), 0.5)
  editor.undo()
  assert.equal(editor.getSnapshot().map, before)
})

test('the step and the radius of the Land brush stay in their limits', () => {
  const editor = createEditor()
  editor.setLand({ radius: 500, step: 0.04 })
  assert.deepEqual(editor.getSnapshot().landBrush, { mode: 'raise', radius: 50, step: 0.1 })
  editor.setLand({ mode: 'lower', radius: 0, step: 99 })
  assert.deepEqual(editor.getSnapshot().landBrush, { mode: 'lower', radius: 1, step: 10 })
  editor.setLand({ radius: NaN, step: 1.26 })
  editor.setLand({ step: 1.26 })
  assert.deepEqual(editor.getSnapshot().landBrush, { mode: 'lower', radius: 1, step: 1.3 })
})

test('a full land gives a message, and the next stroke starts without it', () => {
  const land = Array.from({ length: LIMITS.land }, (_, i): [number, number, number] => [-500 + (i % 400), -500 + Math.floor(i / 400), 1])
  const editor = createEditor({ ...emptyMap(), land })
  const before = editor.getSnapshot().map
  paintLand(editor, [100, 100])
  assert.equal(editor.getSnapshot().notice, `No more than ${LIMITS.land} land corners`)
  assert.equal(editor.getSnapshot().map, before)
  assert.equal(editor.getSnapshot().canUndo, false)
  paintLand(editor, [-1600, -1600])
  assert.equal(editor.getSnapshot().notice, '')
})

/** A road over a hill, its middle point 2 m above the land, and that point selected. */
const onHill = () => {
  const editor = withRoad()
  paintLand(editor, [0, -30], { radius: 50, step: 10 })
  editor.setTool('select')
  click(editor, [0, -30])
  editor.setHeight(2)
  return editor
}
/** The height that the land lifts the road by at its middle. */
const baseInMiddle = (editor: Editor) => {
  const { map } = editor.getSnapshot()
  return groundOf(map).baseAt(map.roads[0], lengthOf(map.roads[0]) / 2)
}

test('"Own height" and back leaves each point of a road where it is, one undo step each', () => {
  const editor = onHill()
  const before = editor.getSnapshot().map
  const [road] = before.roads
  const base = baseInMiddle(editor)
  assert.ok(base > 5)
  editor.setRoad({ ownHeight: false })
  assert.equal(editor.getSnapshot().map, before)

  editor.setRoad({ ownHeight: true })
  const [own] = roads(editor)
  assert.equal(own.ownHeight, true)
  assert.equal(heightOf(own.points[1]), (Math.round(base * 10) + 20) / 10)
  // The ends are on the hill too, at the land under them
  assert.ok(heightOf(own.points[0]) > 1 && heightOf(own.points[2]) > 1)
  assert.equal(baseInMiddle(editor), 0)

  editor.setRoad({ ownHeight: false })
  assert.deepEqual(roads(editor)[0], road)
  assert.equal('ownHeight' in roads(editor)[0], false)
  editor.undo()
  assert.equal(roads(editor)[0], own)
  editor.undo()
  assert.equal(editor.getSnapshot().map, before)
})

test('back to "Follow the land" a point below the land goes up to it', () => {
  const editor = onHill()
  editor.setRoad({ ownHeight: true })
  editor.setHeight(-5)
  editor.setRoad({ ownHeight: false })
  assert.deepEqual(roads(editor)[0].points[1], [0, -30])
})

test('a road with "Own height" does not move when the land under it is painted, the land goes to the road', () => {
  const editor = onHill()
  editor.setRoad({ ownHeight: true })
  const height = heightOf(roads(editor)[0].points[1])
  paintLand(editor, [0, -30], { radius: 20, step: 10 })
  assert.equal(baseInMiddle(editor), 0)
  // The corner 2 m beside the middle of the road is painted higher than the road, the land there has the height of the road
  assert.equal(cornerOf(editor, 0, -8), 20)
  const beside = groundOf(editor.getSnapshot().map).landAt(0, -32)
  assert.ok(height < 19 && Math.abs(beside - height) < 1e-9, `${beside} is not ${height}`)
})

test('the height field and the arrow go to -100 only with "Own height"', () => {
  const editor = withRoad()
  click(editor, [0, -30])
  editor.setHeight(-3)
  assert.equal(editor.getSnapshot().notice, 'Height must be from 0 to 100')
  editor.dragHeight(-3)
  editor.endDrag()
  assert.deepEqual(roads(editor)[0].points[1], [0, -30])
  editor.setRoad({ ownHeight: true })
  editor.setHeight(-3)
  assert.deepEqual(roads(editor)[0].points[1], [0, -30, -3])
  editor.dragHeight(-200)
  editor.endDrag()
  assert.equal(heightOf(roads(editor)[0].points[1]), -100)
  editor.setHeight(-101)
  assert.equal(editor.getSnapshot().notice, 'Height must be from -100 to 100')
})

test('an object can be placed 300 km from the start', () => {
  const editor = createEditor()
  editor.setTool('object')
  click(editor, [300000, 0])
  assert.equal(editor.getSnapshot().map.objects[0].x, 300000)
})

// -- Many roads at once: addRoads and placeRoads --

/** A straight road of `length` metres in the row `row`. */
const found = (id: string, row: number, length = 10) => asphalt(id, 12, [[0, row * 30], [length, row * 30]])
const founds = (count: number) => Array.from({ length: count }, (_, i) => found(`f${i}`, i))
const ids = (list: readonly Road[]) => list.map(({ id }) => id)

test('addRoads is one undo step', () => {
  const editor = createEditor()
  assert.deepEqual(editor.addRoads(founds(12)), founds(12))
  assert.deepEqual(roads(editor), founds(12))
  editor.undo()
  assert.deepEqual([roads(editor), editor.getSnapshot().canUndo], [[], false])
  editor.redo()
  assert.deepEqual(roads(editor), founds(12))
})

test('addRoads takes the roads in their order up to the limits', () => {
  assert.deepEqual(ids(createEditor().addRoads(founds(130))), ids(founds(LIMITS.roads)))
  const nearly = createEditor({ ...emptyMap(), roads: Array.from({ length: 95 }, (_, i) => found(`old${i}`, -i - 1)) })
  assert.deepEqual(ids(nearly.addRoads(founds(130))), ids(founds(5)))
  assert.equal(roads(nearly).length, 100)
  const long = [found('a', 0, LIMITS.length - 100), found('b', 1, 200), found('c', 2, 50)]
  assert.deepEqual(ids(createEditor().addRoads(long)), ['a', 'c'])
})

test('addRoads leaves out a road with too many points or a point too far; with none left there is no step', () => {
  const many = asphalt('many', 12, Array.from({ length: LIMITS.roadPoints + 1 }, (_, i): RoadPoint => [i, 0]))
  const far = asphalt('far', 12, [[LIMITS.coordinate, 0], [LIMITS.coordinate + 1, 0]])
  const editor = createEditor()
  assert.deepEqual(editor.addRoads([many, far]), [])
  assert.deepEqual([roads(editor), editor.getSnapshot().canUndo], [[], false])
  assert.deepEqual(ids(editor.addRoads([many, found('a', 0), far])), ['a'])
})

test('placeRoads moves the roads in one step; past a limit nothing changes; gone ids are no step', () => {
  const editor = createEditor()
  editor.addRoads(founds(2))
  const start = editor.getSnapshot().map
  const to = (x: number) => (road: Road): Road => ({ ...road, points: [[0, 0], [x, 0]] })
  assert.equal(editor.placeRoads(['f0', 'f1'], to(LIMITS.length)), TOO_LONG)
  const away = (road: Road): Road => ({ ...road, points: [[LIMITS.coordinate, 0], [LIMITS.coordinate + 1, 0]] })
  assert.equal(editor.placeRoads(['f0'], away), `A road point is more than ${LIMITS.coordinate} m from 0`)
  assert.equal(editor.placeRoads(['gone'], to(20)), undefined)
  assert.equal(editor.getSnapshot().map, start)
  assert.equal(editor.placeRoads(['f0', 'gone'], to(20)), undefined)
  assert.deepEqual(roads(editor).map(({ points }) => points[1]), [[20, 0], [10, 30]])
  editor.undo()
  assert.equal(editor.getSnapshot().map, start)
  editor.undo()
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('addRoads during a drag of an object and during a road by hand keeps both, in separate steps', () => {
  const dragged = createEditor({ ...emptyMap(), objects: [rock('o', 0, 0)] })
  dragged.press([0, 0], 1, 0, false, { item: 'o' })
  dragged.dragTo([5, 5])
  dragged.addRoads(founds(2))
  assert.deepEqual([dragged.getSnapshot().map.objects[0].x, roads(dragged).length], [5, 2])
  dragged.undo()
  assert.deepEqual([dragged.getSnapshot().map.objects[0].x, roads(dragged).length], [5, 0])

  const drawn = createEditor()
  drawn.setTool('asphalt')
  drag(drawn, [[0, 500], [40, 500], [80, 500]])
  drawn.addRoads(founds(2))
  assert.equal(roads(drawn).length, 3)
  drawn.undo()
  assert.equal(roads(drawn).length, 1)
})

test('addRoads keeps a place for the road that is being drawn', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  click(editor, [0, -500])
  click(editor, [50, -500])
  assert.equal(editor.addRoads(founds(130)).length, LIMITS.roads - 1)
  editor.finish()
  assert.equal(roads(editor).length, LIMITS.roads)
})

test('placeRoads counts the road that is being drawn or extended', () => {
  const long = (road: Road): Road => ({ ...road, points: [[0, 0], [LIMITS.length - 100, 0]] })
  const drawn = createEditor()
  drawn.addRoads(founds(1))
  drawn.setTool('asphalt')
  click(drawn, [0, 500])
  click(drawn, [5000, 500])
  const extended = createEditor({ ...emptyMap(), roads: [found('f0', 0), found('old', 1)] })
  extended.select('old')
  extended.extend('end')
  click(extended, [5000, 30])
  for (const editor of [drawn, extended]) {
    const { map, draft } = editor.getSnapshot()
    assert.equal(editor.placeRoads(['f0'], long), TOO_LONG)
    assert.equal(editor.getSnapshot().map, map)
    assert.deepEqual(editor.getSnapshot().draft, draft)
  }
})

test('placeRoads of the road that is being extended finishes it first, so that all its points move', () => {
  const editor = createEditor({ ...emptyMap(), roads: [asphalt('a', 8, [[0, 0], [100, 0]])] })
  editor.press([50, 0], 1, (time += 1000))
  editor.extend('end')
  click(editor, [150, 0])
  editor.placeRoads(['a'], (road) => ({ ...road, points: road.points.map(([x, z]): RoadPoint => [x, z + 1000]) }))
  assert.deepEqual(points(editor), [[0, 1000], [100, 1000], [150, 1000]])
  assert.deepEqual(editor.getSnapshot().draft, [])
})

// -- Garage --

const garageOf = (editor: Editor) => editor.getSnapshot().map.garage
/** Undoes until nothing is left and says how many steps that were. */
const undos = (editor: Editor) => {
  let count = 0
  for (; editor.getSnapshot().canUndo; count++) editor.undo()
  return count
}
const gates = () => [gateAt('g', -40), gateAt('f', 40)]
/** The garage put at (100, 200) with the tool, and chosen. */
const withGarage = () => {
  const editor = createEditor()
  editor.setTool('garage')
  click(editor, [100, 200])
  return editor
}

test('a new map has no garage', () => {
  assert.equal(emptyMap().garage, undefined)
  assert.equal(Object.hasOwn(emptyMap(), 'garage'), false)
})

test('the garage tool puts the one garage and chooses it; the next click moves it and keeps its turn', () => {
  const editor = withGarage()
  const { id } = garageOf(editor)!
  assert.deepEqual(garageOf(editor), { id, x: 100, z: 200, turn: 0 })
  assert.deepEqual(editor.getSnapshot().selection, { item: id })
  editor.setItem({ turn: 1.5 })
  click(editor, [300, 0])
  assert.deepEqual(garageOf(editor), { id, x: 300, z: 0, turn: 1.5 })
  assert.deepEqual(editor.getSnapshot().selection, { item: id })
  assert.equal(undos(editor), 3)
  assert.equal(Object.hasOwn(editor.getSnapshot().map, 'garage'), false)
})

test('a click where the garage already stands is no undo step', () => {
  const editor = withGarage()
  click(editor, [100, 200])
  assert.equal(undos(editor), 1)
})

test('drag, turn and delete of the garage are one undo step each, and there is no copy', () => {
  const editor = withGarage()
  const placed = garageOf(editor)!
  editor.setTool('select')
  click(editor, [100, 200])
  assert.deepEqual(editor.getSnapshot().selection, { item: placed.id })
  for (const x of [101, 103, 105]) editor.dragTo([x, 210])
  editor.endDrag()
  assert.deepEqual(garageOf(editor), { ...placed, x: 105, z: 210 })
  editor.setItem({ turn: 2 })
  const turned = { ...placed, x: 105, z: 210, turn: 2 }
  assert.deepEqual(garageOf(editor), turned)
  for (const turn of [2.1, 2.2, 0.5]) editor.dragTurn(turn)
  editor.endDrag()
  assert.deepEqual(garageOf(editor), { ...turned, turn: 0.5 })
  const before = editor.getSnapshot().map
  editor.copy()
  assert.equal(editor.getSnapshot().map, before)
  editor.remove()
  assert.equal(Object.hasOwn(editor.getSnapshot().map, 'garage'), false)
  assert.equal(editor.getSnapshot().selection, undefined)
  editor.undo()
  assert.deepEqual(garageOf(editor), { ...turned, turn: 0.5 })
  editor.undo()
  assert.deepEqual(garageOf(editor), turned)
  editor.undo()
  assert.deepEqual(garageOf(editor), { ...placed, x: 105, z: 210 })
  editor.undo()
  assert.deepEqual(garageOf(editor), placed)
  editor.redo()
  assert.deepEqual(garageOf(editor), { ...placed, x: 105, z: 210 })
})

test('a map has a garage or gates: each tool refuses with its own notice', () => {
  const race = createEditor({ ...emptyMap(), gates: gates() })
  const before = race.getSnapshot().map
  race.setTool('garage')
  assert.equal(race.preview([100, 200], 1), undefined)
  click(race, [100, 200])
  assert.equal(race.getSnapshot().map, before)
  assert.equal(race.getSnapshot().notice, 'A map with gates has no garage')
  assert.equal(race.getSnapshot().canUndo, false)

  const home = withGarage()
  const kept = home.getSnapshot().map
  home.setTool('gate')
  assert.equal(home.preview([0, -30], 1), undefined)
  click(home, [0, -30])
  assert.equal(home.getSnapshot().map, kept)
  assert.equal(home.getSnapshot().notice, 'Delete the garage first: a map with gates has no garage')
})

test('a file with a garage and gates opens: the garage can be chosen and deleted there', () => {
  const garage = { id: 'h', x: 100, z: 200, turn: 0 }
  const editor = createEditor({ ...emptyMap(), gates: gates(), garage })
  click(editor, [100, 200])
  assert.deepEqual(editor.getSnapshot().selection, { item: 'h' })
  editor.remove()
  assert.equal(Object.hasOwn(editor.getSnapshot().map, 'garage'), false)
  assert.equal(editor.getSnapshot().map.gates.length, 2)
})

test('random changes neither the place nor the turn of the garage, and its ghost stays', () => {
  const editor = withGarage()
  editor.setItem({ turn: 1.5 })
  editor.setRandom(true)
  assert.deepEqual(editor.preview([300, 0], 1), { kind: 'garage', index: 0, value: { ...garageOf(editor)!, x: 300, z: 0 } })
  click(editor, [300, 0])
  assert.deepEqual(garageOf(editor), { id: garageOf(editor)!.id, x: 300, z: 0, turn: 1.5 })
})

test('a road or a thing on the garage is taken before it; where nothing is seen, the garage is', () => {
  const garage = { id: 'h', x: 100, z: 200, turn: 0 }
  // Through the door zone, which is at z 186.5 to 191.7
  const map = { ...emptyMap(), garage, roads: [asphalt('a', 4, [[60, 189], [140, 189]])], objects: [rock('r', 100, 200)] }
  assert.deepEqual(hitTest(map, undefined, [100, 189], 1), { road: 'a' })
  assert.deepEqual(hitTest(map, undefined, [100, 200], 1), { item: 'r' })
  assert.deepEqual(hitTest(map, undefined, [105, 206], 1), { item: 'h' })
  assert.equal(hitTest(map, undefined, [120, 200], 1), undefined)
  // The 3D view does not pick the house: it says that nothing is under the mouse
  const editor = createEditor(map)
  assert.equal(editor.press([105, 206], 1, (time += 1000), false, null), 'item')
  assert.deepEqual(editor.getSnapshot().selection, { item: 'h' })
  editor.press([120, 200], 1, (time += 1000), false, null)
  assert.equal(editor.getSnapshot().selection, undefined)
  editor.select('h')
  assert.deepEqual(editor.getSnapshot().selection, { item: 'h' })
})
