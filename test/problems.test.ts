import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BridgeMap, Found } from '../src/bridge-finder.ts'
import { bridgesOf } from '../src/bridges.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import { exportMap, openFile } from '../src/files.ts'
import { readMap } from '../src/map-file.ts'
import type { MapFile, Road } from '../src/map-file.ts'
import { CHECK_DELAY, boxOf, createChecker } from '../src/problems.ts'

const onPage = async (map: BridgeMap) => bridgesOf(map)

const start = () => ({
  ...emptyMap(),
  roads: [{ id: 'r1', surface: 'asphalt' as const, width: 10, points: [[-60, -30], [60, -30]] as [number, number][] }],
  objects: [{ id: 'o1', asset: 'Nothing', x: 5, z: -60, turn: 0, scale: 1, seed: 0 }],
  walls: [{ id: 'w1', asset: 'Wall_Nothing', x: 30, z: -50, turn: 0, pieces: ['Straight'] }],
})

test('a problem id selects the thing; another id does nothing', () => {
  const editor = createEditor(start())
  editor.select('o1')
  assert.deepEqual(editor.getSnapshot().selection, { item: 'o1' })
  editor.select('r1')
  assert.deepEqual(editor.getSnapshot().selection, { road: 'r1' })
  const before = editor.getSnapshot()
  editor.select('nothing')
  assert.equal(editor.getSnapshot(), before)
  editor.select('w1')
  assert.deepEqual(editor.getSnapshot().selection, { item: 'w1' })
  assert.deepEqual(boxOf(before.map, 'w1'), { minX: 24, maxX: 40, minZ: -50, maxZ: -41.5 })
  assert.deepEqual(boxOf(before.map, 'o1'), { minX: 5, maxX: 5, minZ: -60, maxZ: -60 })
  assert.equal(boxOf(before.map, 'nothing'), undefined)
})

test('the check runs after the last change and not while drawing; errors come first', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const editor = createEditor(start())
  const checker = createChecker(editor, onPage)
  const stop = checker.start()
  assert.deepEqual([...checker.getSnapshot().errors], ['o1', 'w1'])
  checker.show([{ level: 'warning', message: 'w' }, { level: 'error', id: 'o1', message: 'e' }])
  assert.deepEqual(checker.getSnapshot().problems.map(({ level }) => level), ['error', 'warning'])
  checker.show(readMap(editor.getSnapshot().map).problems)
  editor.newMap()
  editor.setTool('asphalt')
  editor.press([0, -90], 1, 1000)
  t.mock.timers.tick(CHECK_DELAY * 3)
  assert.equal(checker.getSnapshot().errors.size, 2)
  editor.escape()
  t.mock.timers.tick(CHECK_DELAY)
  assert.equal(checker.getSnapshot().errors.size, 0)
  stop()
})

// Each road crosses the other in the middle of 300 m: room for both ramps
const crossing = (first: string, second: string): MapFile => ({
  ...emptyMap(),
  garage: { id: 'garage', x: 8, z: 21.5, turn: 0 },
  roads: [
    { id: first, surface: 'asphalt', width: 10, points: [[-250, -60], [50, -60]] },
    { id: second, surface: 'asphalt', width: 10, points: [[-100, -210], [-100, 90]] },
  ],
})

/** A `find` that answers only when the test says so. */
function late() {
  const calls: { roads: Road[]; answer: () => Promise<void> }[] = []
  const find = (map: BridgeMap) =>
    new Promise<Found>((resolve) => {
      const answer = async () => {
        resolve(bridgesOf(map))
        await new Promise(setImmediate)
      }
      calls.push({ roads: map.roads, answer })
    })
  return { calls, find }
}

test('the bridges come late: the last ones stay until then, and an answer for old roads is dropped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const tick = () => t.mock.timers.tick(CHECK_DELAY)
  const map = { ...crossing('a', 'b'), objects: [{ id: 'o1', asset: 'Nothing', x: 200, z: 200, turn: 0, scale: 1, seed: 0 }] }
  const editor = createEditor(map)
  const { calls, find } = late()
  const checker = createChecker(editor, find)
  const stop = checker.start()
  const raised = () => checker.getSnapshot().bridges.map(({ road }) => road)

  // The other problems are there at once
  assert.deepEqual([...checker.getSnapshot().errors], ['o1'])
  assert.deepEqual(raised(), [])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].roads, editor.getSnapshot().map.roads)
  await calls[0].answer()
  assert.deepEqual(raised(), ['b'])

  // The same roads array is not asked again
  editor.select('o1')
  editor.remove()
  tick()
  assert.equal(checker.getSnapshot().errors.size, 0)
  assert.equal(calls.length, 1)

  // After a change, and then an undo, with the answers in the wrong order
  editor.select('b')
  editor.moveRoad('under')
  tick()
  assert.deepEqual(raised(), ['b'])
  editor.undo() // the object is still deleted: this takes back the move
  tick()
  assert.equal(calls.length, 3)
  await calls[2].answer()
  await calls[1].answer()
  assert.deepEqual(raised(), ['b'])

  // An answer between a change and its check is dropped; an undo to the checked roads asks again
  editor.moveRoad('under')
  tick()
  assert.equal(calls.length, 4)
  editor.moveRoad('over')
  await calls[3].answer()
  assert.deepEqual(raised(), ['b'])
  editor.undo()
  tick()
  assert.equal(calls.length, 5)
  await calls[4].answer()
  assert.deepEqual(raised(), ['a'])

  // Another file: the old answer that is still on its way never shows
  editor.moveRoad('over')
  tick()
  const opened = await openFile(editor, { size: 1, text: async () => JSON.stringify(crossing('c', 'd')) })
  checker.show(opened.problems ?? [])
  assert.deepEqual(raised(), ['a'])
  assert.equal(calls.length, 7)
  await calls[6].answer()
  assert.deepEqual(raised(), ['d'])
  await calls[5].answer()
  assert.deepEqual(raised(), ['d'])
  tick()
  assert.equal(calls.length, 7)
  stop()
})

test('a crossing that is too short gives a warning with the road id, after the errors; the save still works', async () => {
  const map = crossing('a', 'b')
  map.roads[1].points = [[-100, -120], [-100, 0]]
  map.objects = [{ id: 'o1', asset: 'Nothing', x: 200, z: 200, turn: 0, scale: 1, seed: 0 }]
  const editor = createEditor(map)
  const checker = createChecker(editor, onPage)
  const stop = checker.start()
  await new Promise(setImmediate)
  const { problems, bridges } = checker.getSnapshot()
  assert.deepEqual(problems.map(({ level, id }) => [level, id]), [['error', 'o1'], ['warning', 'b']])
  assert.match(problems[1].message, /^too short for a bridge over road a/)
  assert.deepEqual(bridges, [])
  assert.ok(exportMap({ ...map, objects: [] }, bridges).text)

  // A check shown again keeps the warning, once
  checker.show([])
  assert.deepEqual(checker.getSnapshot().problems.map(({ id }) => id), ['b'])
  assert.deepEqual(readMap(map).problems.map(({ id }) => id), ['o1'])
  stop()
})

test('the bridges are asked again when the land or the garage changes, and an answer for the old land is dropped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const map = crossing('a', 'b')
  const editor = createEditor(map)
  const { calls, find } = late()
  const checker = createChecker(editor, find)
  const stop = checker.start()
  // Painted under the upper road, so there is no bridge on this land
  editor.replaceMap({ ...map, land: [[-25, 0, 1]] })
  t.mock.timers.tick(CHECK_DELAY)
  assert.equal(calls.length, 2)
  await calls[1].answer()
  await calls[0].answer()
  assert.deepEqual(checker.getSnapshot().bridges, [])
  assert.ok(checker.getSnapshot().problems.some(({ message }) => message === 'no bridge over road a: the land must be at 0 there'))

  editor.replaceMap({ ...editor.getSnapshot().map, garage: { id: 'garage', x: 500, z: 500, turn: 0 } })
  t.mock.timers.tick(CHECK_DELAY)
  assert.equal(calls.length, 3)
  stop()
})
