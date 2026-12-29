import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bridgesOf } from '../src/bridges.ts'
import { lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import { createEditor } from '../src/editor.ts'
import { FLAT } from '../src/ground.ts'
import type { MapFile, Road } from '../src/map-file.ts'
import { errorLines, mouseLines, selectedLines } from '../src/mark-lines.ts'
import type { Line3 } from '../src/mark-lines.ts'
import { nearestOn, topAt } from '../src/road-shape.ts'
import { areaOf } from '../src/walls.ts'

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const road = (id: string, points: Road['points'], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const rock = (id: string, x: number, z: number, scale = 1) => ({ id, asset: 'Rock_Single_A', x, z, turn: 0, scale, seed: 0 })
const near = (actual: number, expected: number, within = 1e-6) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not ${expected}`)

/** A closed circle of 32 parts around `x`, `z`. */
function isCircle(line: Line3, [x, z]: Point, radius: number, height?: number) {
  assert.equal(line.length, 33)
  assert.deepEqual(line[32], line[0])
  assert.equal(new Set(line.map(String)).size, 32)
  for (const [px, py, pz] of line) {
    near(Math.hypot(px - x, pz - z), radius)
    if (height !== undefined) near(py, height)
  }
}

test('the edges of a raised road lie on it', () => {
  const raised = road('a', [[-40, 0, 0], [0, 0, 6], [40, 20, 6]], { width: 8 })
  const map = mapOf({ roads: [raised] })
  const { bridges } = bridgesOf(map)
  const lines = selectedLines(map, { road: 'a', point: 1 }, bridges)
  assert.equal(lines.length, 2)
  const centre = lineOf(raised.points)
  for (const line of lines) {
    for (const [x, y, z] of line.slice(1, -1)) {
      const on = nearestOn([x, z], centre, 100)
      assert.ok(on)
      near(Math.hypot(x - on.at[0], z - on.at[1]), 4, 0.01)
      near(y, topAt(raised, bridges, on.metres, FLAT) + 0.05, 0.02)
    }
    // From one end to the other
    for (const [[endX, endZ], height, [x, y, z]] of [[raised.points[0], 0, line[0]], [raised.points[2], 6, line[line.length - 1]]] as const) {
      near(Math.hypot(x - endX, z - endZ), 4, 0.01)
      near(y, height + 0.05)
    }
  }
  // One on each side
  lines[0].forEach(([x, , z], i) => near(Math.hypot(x - lines[1][i][0], z - lines[1][i][2]), 8, 0.01))

  const roads = [road('low', [[-200, 0], [200, 0]]), road('high', [[0, -200], [0, 200]])]
  const [edge] = selectedLines(mapOf({ roads }), { road: 'high' }, bridgesOf({ roads }).bridges)
  near(Math.max(...edge.map(([, y]) => y)), 6.25, 1e-6)
})

test('a circle around an object, a hole on a deck, a gate; the outline of a wall', () => {
  const climb = road('a', [[-40, 0, 0], [40, 0, 8]])
  const wall = { id: 'w', asset: 'Wall_Soil', x: 100, z: 100, turn: 0.5, pieces: ['Straight_A', 'Curve_Left'] }
  const map = mapOf({
    roads: [climb],
    objects: [rock('o', 10, 20, 2), rock('small', 30, 20, 0.1)],
    holes: [{ id: 'h', asset: 'Road_Pothole_Giant', x: 5, z: 0, turn: 0 }],
    gates: [{ id: 'g', x: 0, z: 30, height: 5, turn: 0, width: 8 }],
    walls: [wall],
  })
  const { bridges } = bridgesOf(map)
  const of = (item: string) => {
    const lines = selectedLines(map, { item }, bridges)
    assert.equal(lines.length, item === 'w' ? 4 : 1)
    return lines
  }
  isCircle(of('o')[0], [10, 20], 1.85, 0.05)
  isCircle(of('small')[0], [30, 20], 0.5, 0.05)
  isCircle(of('g')[0], [0, 30], 4, 5.05)

  const [hole] = of('h')
  isCircle(hole, [5, 0], 1.1)
  const centre = lineOf(climb.points)
  for (const [x, y, z] of hole) near(y, topAt(climb, bridges, nearestOn([x, z], centre, 100)?.metres ?? NaN, FLAT) + 0.05, 0.01)
  // Not flat: each place has its own height
  assert.ok(Math.max(...hole.map(([, y]) => y)) - Math.min(...hole.map(([, y]) => y)) > 0.1)

  assert.deepEqual(of('w'), areaOf(wall).shapes.map(({ points }) => [...points, points[0]].map(([x, z]) => [x, 0.05, z])))
})

test('errors have the same shapes; an id of no thing has none', () => {
  const map = mapOf({
    roads: [road('a', [[-40, 0], [40, 0]])],
    objects: [rock('o', 10, 20), rock('o', 50, 50)],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }],
    gates: [{ id: 'g', x: 0, z: 30, height: 0, turn: 0, width: 8 }],
    walls: [{ id: 'w', asset: 'Wall_Soil', x: 100, z: 100, turn: 0, pieces: ['Straight_A'] }],
  })
  for (const id of ['h', 'g', 'w']) assert.deepEqual(errorLines(map, new Set([id]), []), selectedLines(map, { item: id }, []))
  assert.deepEqual(errorLines(map, new Set(['a']), []), selectedLines(map, { road: 'a' }, []))
  // Both things with one id are marked
  const two = errorLines(map, new Set(['o']), [])
  assert.equal(two.length, 2)
  isCircle(two[0], [10, 20], 0.925, 0.05)
  isCircle(two[1], [50, 50], 0.925, 0.05)
  assert.equal(errorLines(map, new Set(['o', 'a', 'w']), []).length, 2 + 2 + 3)
  assert.deepEqual(errorLines(map, new Set(['nothing']), []), [])
  assert.deepEqual(errorLines(map, new Set(), []), [])
  assert.deepEqual(selectedLines(map, { item: 'nothing' }, []), [])
  assert.deepEqual(selectedLines(map, { road: 'nothing' }, []), [])
  assert.deepEqual(selectedLines(map, undefined, []), [])

  const roads = [road('low', [[-200, 0], [200, 0]]), road('high', [[0, -200], [0, 200]])]
  const over = mapOf({ roads, holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }] })
  const { bridges } = bridgesOf({ roads })
  // The hole and the road are marked 6.2 m up, on the bridge
  near(errorLines(over, new Set(['h']), bridges)[0][0][1], 6.25)
  near(Math.max(...errorLines(over, new Set(['high']), bridges)[0].map(([, y]) => y)), 6.25)
})

test('the ring of a selected tree goes around its crown, its red ring stays at its trunk', () => {
  const map = mapOf({ objects: [{ id: 't', asset: 'Tree_Pine', x: 10, z: 20, turn: 0, scale: 1.2, seed: 0 }] })
  const [blue] = selectedLines(map, { item: 't' }, [])
  isCircle(blue, [10, 20], 2.9 * 1.2)
  const [red] = errorLines(map, new Set(['t']), [])
  // The smallest ring of a mark: the trunk is thinner
  isCircle(red, [10, 20], 0.5)
})

test('of two things with one id only the selected one has no red lines', () => {
  const map = mapOf({ roads: [road('o', [[-40, 0], [40, 0]])], objects: [rock('o', 10, 20), rock('o', 50, 50)] })
  const errors = new Set(['o'])
  // The first object with the id is the selected one; the road and the second object stay red
  const item = errorLines(map, errors, [], { item: 'o' })
  assert.equal(item.length, 2 + 1)
  isCircle(item[2], [50, 50], 0.925, 0.05)
  const roadSelected = errorLines(map, errors, [], { road: 'o' })
  assert.equal(roadSelected.length, 2)
  isCircle(roadSelected[0], [10, 20], 0.925, 0.05)
})

test('the brush circle is at the mouse with its radius, the draft ends at the mouse; without a mouse: nothing, or only the draft', () => {
  const editor = createEditor()
  const lines = (mouse?: Point) => mouseLines(editor.getSnapshot(), mouse)
  assert.deepEqual(lines([3, 4]), [])
  editor.setTool('brush')
  editor.setBrush({ radius: 12 })
  isCircle(lines([3, 4])[0], [3, 4], 12, 0.05)
  assert.deepEqual(lines(), [])
  editor.setTool('grass')
  editor.setGrass({ radius: 6 })
  isCircle(lines([3, 4])[0], [3, 4], 6, 0.05)
  assert.deepEqual(lines(), [])

  editor.setTool('asphalt')
  assert.deepEqual(lines([20, 20]), [])
  editor.press([0, 0], 1, 1000)
  assert.deepEqual(lines(), [])
  editor.press([20, 0], 1, 2000)
  const ends = (mouse?: Point) => {
    const all = lines(mouse)
    assert.equal(all.length, 1)
    return [all[0][0], all[0][all[0].length - 1]].map((point) => point.map((value) => Math.round(value * 1000) / 1000))
  }
  assert.deepEqual(ends(), [[0, 0.05, 0], [20, 0.05, 0]])
  assert.deepEqual(ends([20, 20]), [[0, 0.05, 0], [20, 0.05, 20]])
  // The mouse on the last point adds nothing
  assert.deepEqual(lines([20, 0]), lines())
})

test('a road drawn by hand has no line to the mouse: the draft ends there', () => {
  const editor = createEditor()
  editor.setTool('asphalt')
  editor.press([0, 0], 1, 1000)
  editor.paintTo([20, 0])
  // The mouse can be away from the last point: past a limit the draft stays behind
  const lines = mouseLines(editor.getSnapshot(), [20, 20])
  assert.equal(lines.length, 1)
  near(lines[0][lines[0].length - 1][2], 0)
  assert.deepEqual(lines, mouseLines(editor.getSnapshot(), undefined))
})

test('a road of one point has no lines and nothing throws', () => {
  const roads = [road('none', []), road('one', [[0, 0]]), road('two', [[5, 5], [5, 5]])]
  const map = mapOf({
    roads,
    objects: [{ ...rock('o', 10, 20), asset: 'Tree_Nothing' }],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }, { id: 'lost', asset: 'Hole_Nothing', x: 30, z: 40, turn: 0 }],
    walls: [{ id: 'w', asset: 'Wall_Nothing', x: 100, z: 100, turn: 0, pieces: ['Nothing'] }],
  })
  const { bridges } = bridgesOf(map)
  for (const { id } of roads) assert.deepEqual(selectedLines(map, { road: id }, bridges), [])
  assert.deepEqual(errorLines(map, new Set(roads.map(({ id }) => id)), bridges), [])
  const marks = errorLines(map, new Set(['o', 'h', 'lost', 'w']), bridges)
  assert.equal(marks.length, 1 + 2 + 3)
  assert.ok(marks.flat(2).every(Number.isFinite))
  isCircle(marks[1], [0, 0], 0.5, 0.05)
  isCircle(marks[2], [30, 40], 0.5, 0.05)
})

test('while a road gets longer, the lines are the whole road with its new curve', () => {
  const editor = createEditor(mapOf({ roads: [road('a', [[-40, 0], [0, 0, 6]], { width: 8 })] }))
  editor.select('a')
  editor.extend('end')
  assert.deepEqual(mouseLines(editor.getSnapshot(), undefined), [])
  const lines = mouseLines(editor.getSnapshot(), [40, 20])
  assert.equal(lines.length, 2)
  for (const line of lines) {
    const [first] = line, last = line[line.length - 1]
    assert.ok(Math.hypot(first[0] + 40, first[2]) <= 4.01)
    assert.ok(Math.hypot(last[0] - 40, last[2] - 20) <= 4.01)
    // The new point takes the height of the end that the road goes on from
    near(last[1], 6, 0.1)
  }
})

test('each chosen object has a ring, and no other thing', () => {
  const map = mapOf({ objects: [rock('a', 0, 0), rock('b', 10, 0), rock('c', 20, 5, 3)] })
  const lines = selectedLines(map, undefined, [], ['a', 'c'])
  assert.equal(lines.length, 2)
  near(lines[0][0][2], 0)
  near(lines[1][0][2], 5)
  assert.deepEqual(selectedLines(map, undefined, [], []), [])
})

test('the lines of a road on painted land, and of a hole on it, are at the height of the land', () => {
  const on = road('a', [[0, -100], [100, -100]])
  // Painted 5 m from x = -40 to 140 and z = -140 to -60
  const land = Array.from({ length: 46 * 21 }, (_, k): [number, number, number] => [Math.floor(k / 21) - 10, (k % 21) - 35, 5])
  const map = mapOf({ roads: [on], holes: [{ id: 'h', asset: 'Road_Pothole', x: 50, z: -100, turn: 0 }], land })
  for (const line of selectedLines(map, { road: 'a', point: 0 }, [])) for (const [, y] of line) near(y, 5.05)
  isCircle(errorLines(map, new Set(['h']), [])[0], [50, -100], 0.5, 5.05)
})

test('rings, outlines, the brush and the draft are at the height of the land', () => {
  // Painted 5 m from x = -40 to 140 and z = -140 to -60
  const land = Array.from({ length: 46 * 21 }, (_, k): [number, number, number] => [Math.floor(k / 21) - 10, (k % 21) - 35, 5])
  const map = mapOf({
    land,
    objects: [rock('o', 20, -100), rock('p', 40, -100)],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 50, z: -100, turn: 0 }],
    gates: [{ id: 'g', x: 60, z: -100, height: 2, turn: 0, width: 8 }],
    walls: [{ id: 'w', asset: 'Wall_Soil', x: 80, z: -100, turn: 0, pieces: ['Straight_A'] }],
  })
  const heights = (lines: Line3[]) => [...new Set(lines.flat().map(([, y]) => Math.round(y * 100) / 100))]
  for (const item of ['o', 'h', 'w']) assert.deepEqual(heights(selectedLines(map, { item }, [])), [5.05], item)
  assert.deepEqual(heights(selectedLines(map, { item: 'g' }, [])), [7.05])
  assert.deepEqual(heights(selectedLines(map, undefined, [], ['o', 'p'])), [5.05])
  assert.deepEqual(heights(errorLines(map, new Set(['o', 'h', 'w']), [])), [5.05])

  const editor = createEditor(map)
  editor.setTool('brush')
  assert.deepEqual(heights(mouseLines(editor.getSnapshot(), [20, -100])), [5.05])
  editor.setTool('asphalt')
  editor.press([0, -100], 1, 1000)
  assert.deepEqual(heights(mouseLines(editor.getSnapshot(), [100, -100])), [5.05])
})

test('the circle of the Land brush is at the mouse', () => {
  const editor = createEditor()
  editor.setTool('land')
  editor.setLand({ radius: 12 })
  isCircle(mouseLines(editor.getSnapshot(), [100, 100])[0], [100, 100], 12, 0.05)
})

// -- The garage --

test('the house and the door zone of the garage are outlined where it stands, chosen and with an error', () => {
  const map = mapOf({ garage: { id: 'g', x: 100, z: 50, turn: Math.PI / 2 } })
  const lines = selectedLines(map, { item: 'g' }, [])
  // Turned by a quarter, the door looks to -x
  const boxes = lines.map((line) => {
    assert.equal(line.length, 5)
    assert.deepEqual(line[4], line[0])
    for (const [, y] of line) near(y, 0.05)
    const xs = line.map(([x]) => x), zs = line.map(([, , z]) => z)
    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  })
  const wanted = [[91.7, 108, 42.95, 57.05], [86.5, 91.7, 43, 57]]
  assert.equal(boxes.length, 2)
  boxes.forEach((box, i) => box.forEach((value, k) => near(value, wanted[i][k])))
  assert.deepEqual(errorLines(map, new Set(['g']), []), lines)
  assert.deepEqual(errorLines(map, new Set(['g']), [], { item: 'g' }), [])
})
