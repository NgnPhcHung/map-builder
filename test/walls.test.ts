import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WALL_KINDS } from '../src/assets.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import { LIMITS, readMap } from '../src/map-file.ts'
import type { Garage, Wall } from '../src/map-file.ts'
import { areaOf, circleInArea, distanceToShape, onPiece, otherSide, placesOf } from '../src/walls.ts'

const wall = (patch: Partial<Wall> = {}): Wall => ({ id: 'w', asset: 'Wall_Stone', x: 100, z: 100, turn: 0, pieces: ['Straight'], ...patch })
const road = (z: number) => ({ id: 'r', surface: 'asphalt', width: 10, points: [[60, z], [160, z]] })
const gate = { x: 0, z: 0, height: 0, turn: 0, width: 10 }
const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const found = (patch: object) => readMap({ ...emptyMap(), ...patch }).problems.filter(({ level }) => level === 'error').map(({ id, message }) => `${id} ${message}`)
const close = (a: number, b: number, by = 1e-5) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const end = (row: Wall) => placesOf(row).at(-1)!

test('the steps of the spec', () => {
  for (const [piece, x, z, degrees] of [['Straight', 4, 0, 0], ['Curve_Left', 3.954, -0.521, 15], ['Curve_Right', 3.954, 0.521, -15]] as const) {
    const next = end(wall({ x: 0, z: 0, pieces: [piece] }))
    close(next.x, x, 0.001)
    close(next.z, z, 0.001)
    close(next.turn, (degrees * Math.PI) / 180)
  }
})

test('24 left curves close a circle; left then right has the first direction', () => {
  const circle = end(wall({ pieces: Array(24).fill('Curve_Left') }))
  close(circle.x, 100)
  close(circle.z, 100)
  close(circle.turn, 2 * Math.PI)
  close(end(wall({ pieces: ['Curve_Left', 'Curve_Right'] })).turn, 0)
})

test('pieces and limits', () => {
  const one = (patch: Partial<Wall>) => found({ walls: [wall(patch)] })
  assert.deepEqual(one({}), [])
  for (const piece of ['End_Start', 'End_Finish', 'Straight_A', 'Nothing']) assert.match(one({ pieces: [piece] })[0], /not allowed/)
  assert.deepEqual(one({ asset: 'Wall_Soil', pieces: ['Straight_A', 'Straight_B'] }), [])
  assert.match(one({ pieces: [] })[0], /1 piece or more/)
  assert.match(one({ x: LIMITS.coordinate - 2 })[0], /from 0/)
  assert.match(one({ pieces: Array(LIMITS.wallPieces + 1).fill('Straight') })[0], /more than 100 items/)
  assert.match(found({ walls: Array.from({ length: 21 }, (_, i) => wall({ id: `${i}`, pieces: Array(100).fill('Straight') })) })[0], /more than 2000 pieces/)
  const { x, z, turn, pieces, ...old } = wall()
  assert.equal(readMap({ ...emptyMap(), walls: [{ ...old, points: [[0, 0], [5, 0]] }] }).map, undefined)
})

test('road, solid object and garage: inside and just outside of the area', () => {
  // Stone wall at z 100: the hill ends at 108.56, the ends at x 94.1 and 109.9
  const walls = [wall()]
  assert.match(found({ walls, roads: [road(95.1)] })[0], /road r is in the area/)
  assert.deepEqual(found({ walls, roads: [road(94.9)] }), [])
  assert.match(found({ walls, roads: [road(113.4)] })[0], /road r/)
  assert.deepEqual(found({ walls, roads: [road(113.7)] }), [])
  const rock = (x: number, z: number) => ({ id: 'o', asset: 'Rock_Single_A', x, z, turn: 0, scale: 1, seed: 0 })
  assert.match(found({ walls, objects: [rock(102, 99.2)] })[0], /solid object o/)
  assert.deepEqual(found({ walls, objects: [rock(102, 99)] }), [])
  assert.match(found({ walls, objects: [rock(110.7, 104)] })[0], /solid object o/)
  assert.deepEqual(found({ walls, objects: [rock(110.9, 104)] }), [])
  assert.deepEqual(found({ walls, objects: [{ ...rock(102, 104), asset: 'Grass_Short_A' }] }), [])
  const gates = [{ id: 'a', ...gate }, { id: 'b', ...gate }]
  // The hill reaches back to z 8 from 8 - 8.56
  assert.match(found({ walls: [wall({ x: 6, z: -0.5 })], garage: TODAY })[0], /keep-free zone or the house/)
  assert.deepEqual(found({ walls: [wall({ x: 6, z: -0.7 })], garage: TODAY }), [])
  assert.deepEqual(found({ walls: [wall({ x: 6, z: -0.5 })], gates }), [])
})

test('the area covers both sides of a curve, without a gap', () => {
  for (const asset of WALL_KINDS.keys()) {
    for (const piece of ['Curve_Left', 'Curve_Right']) {
      const row = wall({ asset, turn: 0.7, pieces: [piece, piece, piece] })
      const area = areaOf(row), places = placesOf(row), { depth } = WALL_KINDS.get(asset)!
      for (let i = 0; i < 3; i++) {
        for (let part = 0; part <= 1; part += 0.05) {
          for (const back of [0, depth / 2, depth]) assert.ok(circleInArea(area, onPiece(places[i], piece, part, back), 1e-6), `${asset} ${piece}`)
        }
      }
      for (const shape of area.shapes) assert.equal(distanceToShape(shape.points[0], shape), 0)
    }
  }
})

test('other side: the same line, the hill opposite; twice gives the row back', () => {
  const row = wall({ asset: 'Wall_Soil', turn: 0.4, pieces: ['Straight_A', 'Curve_Left', 'Curve_Left', 'Straight_B', 'Curve_Right'] })
  const flipped = otherSide(row)
  const line = (of: Wall) => placesOf(of).map(({ x, z }): Point => [x, z])
  line(flipped).toReversed().forEach(([x, z], i) => {
    close(x, line(row)[i][0])
    close(z, line(row)[i][1])
  })
  close(Math.cos(flipped.turn - end(row).turn), -1)
  const back = otherSide(flipped)
  assert.deepEqual(back.pieces, row.pieces)
  for (const key of ['x', 'z', 'turn'] as const) close(back[key], row[key])
})

let time = 0
const click = (editor: Editor, at: Point) => editor.press(at, 1, (time += 1000))
const walls = (editor: Editor) => editor.getSnapshot().map.walls

test('editor: each action is one undo step', () => {
  const editor = createEditor()
  editor.setTool('wall')
  editor.setWallKind('Wall_Soil')
  click(editor, [100, 100])
  const actions = [
    () => editor.addPiece('Straight'),
    () => editor.addPiece('Curve_Left'),
    () => editor.addPiece('Straight'),
    () => editor.removePiece(),
    () => editor.otherSide(),
    () => editor.setItem({ asset: 'Wall_Stone' }),
    () => editor.setItem({ asset: 'Wall_Rock' }),
    () => editor.setItem({ turn: 1 }),
    () => {
      editor.setTool('select')
      click(editor, [walls(editor)[0].x, walls(editor)[0].z])
      editor.dragTo([120, 120])
      editor.dragTo([130, 130])
      editor.endDrag()
    },
    () => editor.remove(),
  ]
  const seen = [walls(editor)]
  for (const action of actions) {
    action()
    assert.notDeepEqual(walls(editor), seen.at(-1))
    seen.push(walls(editor))
  }
  assert.deepEqual(seen[3][0].pieces, ['Straight_A', 'Straight_B', 'Curve_Left', 'Straight_A'])
  assert.deepEqual(seen[6][0].pieces, ['Curve_Right', 'Straight', 'Straight'])
  assert.deepEqual(seen[7][0].pieces, ['Curve_Right', 'Straight_A', 'Straight_B'])
  for (const before of seen.slice(0, -1).toReversed()) {
    editor.undo()
    assert.deepEqual(walls(editor), before)
  }
  editor.undo()
  assert.equal(walls(editor).length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('the brush keeps off a wall; a wall over objects deletes nothing', () => {
  const editor = createEditor({ ...emptyMap(), walls: [wall()] })
  editor.setTool('brush')
  editor.setBrush({ group: 'small', density: 'dense', radius: 15 })
  editor.press([102, 104], 1, 0)
  editor.endDrag()
  const { objects } = editor.getSnapshot().map
  assert.ok(objects.length > 0)
  for (const { x, z } of objects) assert.ok(!circleInArea(areaOf(wall()), [x, z], 0.1))
  editor.setTool('wall')
  click(editor, [objects[0].x, objects[0].z])
  assert.equal(editor.getSnapshot().map.objects, objects)
})
